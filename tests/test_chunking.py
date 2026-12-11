from datetime import date

from atlas.ingestion.chunking import chunk_pages
from atlas.models import DocumentMetadata, PageText


def test_chunk_pages_preserves_citation_metadata() -> None:
    metadata = DocumentMetadata(
        document_id="handbook",
        title="Handbook",
        version="1.0",
        effective_date=date(2026, 1, 1),
        status="active",
        allowed_groups=["employees"],
        source_path="handbook.pdf",
    )

    chunks = chunk_pages(
        metadata,
        [
            PageText(page_number=1, text="First page"),
            PageText(page_number=2, text="Second page"),
        ],
    )

    assert [chunk.chunk_id for chunk in chunks] == [
        "handbook-p001-c001",
        "handbook-p002-c001",
    ]
    assert chunks[1].page_number == 2
    assert chunks[1].allowed_groups == ["employees"]


def test_long_page_chunks_preserve_late_evidence_and_original_page(employee_chunk):
    metadata = DocumentMetadata.model_validate(employee_chunk.model_dump())
    text = "Opening background. " * 250 + "The cobalt project launch is November 12."
    chunks = chunk_pages(metadata, [PageText(page_number=7, text=text)])
    assert len(chunks) > 1
    assert all(len(c.text) <= 2400 and c.page_number == 7 for c in chunks)
    assert all(c.text in text for c in chunks)
    assert "The cobalt project launch is November 12." in chunks[-1].text
    assert chunks[-1].chunk_id.endswith(f"p007-c{len(chunks):03d}")
