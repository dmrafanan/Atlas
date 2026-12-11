"""Additive, serialized PDF imports for the local development app."""

from __future__ import annotations

import fcntl
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import List, Tuple

from atlas.ingestion.chunking import chunk_pages
from atlas.ingestion.pdf import extract_pdf
from atlas.ingestion.pipeline import load_chunks, write_chunks
from atlas.models import Chunk


def import_pdf(
    content: bytes,
    filename: str,
    chunks_path: Path,
    upload_dir: Path,
    max_pages: int,
) -> Tuple[List[Chunk], bool]:
    """Validate before changing the corpus; never replace an existing document.

    A file lock protects read/merge/replace across server workers. Atomic corpus
    replacement keeps concurrent search requests from reading partial JSONL.
    """
    upload_dir.mkdir(parents=True, exist_ok=True)
    chunks_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = None
    try:
        with NamedTemporaryFile(dir=upload_dir, suffix=".pdf", delete=False) as stream:
            temporary_path = Path(stream.name)
            stream.write(content)
        metadata, pages = extract_pdf(
            temporary_path, filename=filename, max_pages=max_pages,
        )
        source_path = (upload_dir / f"{sha256(content).hexdigest()}.pdf").resolve()
        metadata = metadata.model_copy(update={"source_path": str(source_path)})
        incoming = chunk_pages(metadata, pages)

        with chunks_path.with_suffix(".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            existing = load_chunks(chunks_path) if chunks_path.exists() else []
            matches = [c for c in existing if c.document_id == metadata.document_id]
            if matches:
                existing_path = Path(matches[0].source_path)
                if existing_path.is_file() and sha256(existing_path.read_bytes()).digest() == (
                    sha256(content).digest()
                ):
                    return matches, True
                raise ValueError("A different PDF already uses this Atlas document ID.")
            already_stored = source_path.exists()
            if not already_stored:
                temporary_path.replace(source_path)
            try:
                write_chunks(existing + incoming, chunks_path)
            except Exception:
                if not already_stored:
                    source_path.unlink(missing_ok=True)
                raise
        return incoming, False
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)
