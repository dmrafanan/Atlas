"""Serialized local-corpus document replacement, permissions and deletion."""

from __future__ import annotations

import fcntl
from datetime import date
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import List, Optional

from atlas.ingestion.chunking import chunk_pages
from atlas.ingestion.pdf import extract_pdf
from atlas.ingestion.pipeline import load_chunks, write_chunks


def change_document(
    chunks_path: Path,
    upload_dir: Path,
    document_id: str,
    *,
    content: Optional[bytes] = None,
    filename: str = "replacement.pdf",
    groups: Optional[List[str]] = None,
    delete: bool = False,
    max_pages: int = 300,
):
    chunks_path.parent.mkdir(parents=True, exist_ok=True)
    upload_dir.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        parsed = None
        if content is not None:
            with NamedTemporaryFile(dir=upload_dir, suffix=".pdf", delete=False) as stream:
                temporary = Path(stream.name)
                stream.write(content)
            parsed = extract_pdf(temporary, filename=filename, max_pages=max_pages)
        with chunks_path.with_suffix(".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            chunks = load_chunks(chunks_path) if chunks_path.exists() else []
            old = [c for c in chunks if c.document_id == document_id]
            if not old:
                raise ValueError("Document not found.")
            kept = [c for c in chunks if c.document_id != document_id]
            incoming = []
            created_source = None
            if not delete:
                if parsed:
                    metadata, pages = parsed
                    source = (upload_dir / f"{sha256(content).hexdigest()}.pdf").resolve()
                    metadata = metadata.model_copy(
                        update={
                            "document_id": document_id,
                            "title": old[0].title,
                            "version": f"{old[0].version}.{sha256(content).hexdigest()[:8]}",
                            "effective_date": date.today(),
                            "status": "active",
                            "allowed_groups": groups or old[0].allowed_groups,
                            "source_path": str(source),
                        }
                    )
                    incoming = chunk_pages(metadata, pages)
                    if not source.exists():
                        temporary.replace(source)
                        created_source = source
                else:
                    incoming = [c.model_copy(update={"allowed_groups": groups}) for c in old]
            try:
                write_chunks(kept + incoming, chunks_path)
            except Exception:
                if created_source:
                    created_source.unlink(missing_ok=True)
                raise
            used = {Path(c.source_path).resolve() for c in kept + incoming}
            for source in {Path(c.source_path).resolve() for c in old}:
                if source.parent == upload_dir.resolve() and source not in used:
                    source.unlink(missing_ok=True)
            return incoming
    finally:
        if temporary:
            temporary.unlink(missing_ok=True)
