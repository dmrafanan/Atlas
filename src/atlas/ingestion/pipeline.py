from __future__ import annotations

from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import List, Optional

from atlas.ingestion.chunking import chunk_pages
from atlas.ingestion.pdf import extract_pdf
from atlas.models import Chunk


def write_chunks(chunks: List[Chunk], output_path: Path) -> None:
    """Readers see either the old corpus or the complete new corpus."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = None
    try:
        with NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=output_path.parent, delete=False,
        ) as stream:
            temporary_path = Path(stream.name)
            for chunk in chunks:
                stream.write(chunk.model_dump_json() + "\n")
        temporary_path.replace(output_path)
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)


def ingest_directory(
    input_dir: Path,
    output_path: Path,
    *,
    default_groups: Optional[List[str]] = None,
) -> List[Chunk]:
    pdf_paths = sorted(p for p in input_dir.iterdir() if p.is_file() and p.suffix.lower() == ".pdf")
    if not pdf_paths:
        raise ValueError(f"No PDF documents found in {input_dir}")

    chunks: List[Chunk] = []
    seen_ids = set()
    for pdf_path in pdf_paths:
        try:
            metadata, pages = extract_pdf(pdf_path, default_groups=default_groups)
        except ValueError as exc:
            raise ValueError(f"{pdf_path.name}: {exc}") from exc
        if metadata.document_id in seen_ids:
            raise ValueError(f"Duplicate document ID: {metadata.document_id}")
        seen_ids.add(metadata.document_id)
        chunks.extend(chunk_pages(metadata, pages))

    write_chunks(chunks, output_path)
    return chunks


def load_chunks(path: Path) -> List[Chunk]:
    chunks = []
    with path.open(encoding="utf-8") as stream:
        for line_number, line in enumerate(stream, start=1):
            if not line.strip():
                continue
            try:
                chunks.append(Chunk.model_validate_json(line))
            except ValueError as exc:
                raise ValueError(f"Invalid chunk at {path}:{line_number}") from exc
    return chunks
