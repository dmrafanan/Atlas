from __future__ import annotations

from typing import Iterable, List

from atlas.models import Chunk, DocumentMetadata, PageText


def _passages(text: str, max_chars: int, overlap: int) -> Iterable[str]:
    start = 0
    while start < len(text):
        end = min(start + max_chars, len(text))
        if end < len(text):
            boundary = max(text.rfind("\n", start, end), text.rfind(". ", start, end))
            if boundary > start + max_chars // 2:
                end = boundary + 1
            else:
                boundary = text.rfind(" ", start, end)
                if boundary > start + max_chars // 2:
                    end = boundary
        passage = text[start:end].strip()
        if passage:
            yield passage
        if end == len(text):
            break
        next_start = max(start + 1, end - overlap)
        # Keep whole words in the overlap, without exceeding the size bound.
        while next_start < end and not text[next_start - 1].isspace():
            next_start += 1
        start = next_start


def chunk_pages(metadata: DocumentMetadata, pages: Iterable[PageText]) -> List[Chunk]:
    """Split long pages into overlapping passages, preserving original PDF pages.

    Short pages keep their original IDs and text for the demo/evaluation corpus.
    """

    chunks = []
    for page in pages:
        for chunk_index, text in enumerate(_passages(page.text, 2400, 240), start=1):
            chunks.append(Chunk(
                chunk_id=(f"{metadata.document_id}-p{page.page_number:03d}-c{chunk_index:03d}"),
                document_id=metadata.document_id,
                title=metadata.title,
                version=metadata.version,
                effective_date=metadata.effective_date,
                status=metadata.status,
                page_number=page.page_number,
                chunk_index=chunk_index,
                text=text,
                allowed_groups=metadata.allowed_groups,
                source_path=metadata.source_path,
            ))
    return chunks
