from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import fitz
import pytest

from atlas.ingestion.chunking import chunk_pages
from atlas.ingestion.imports import import_pdf
from atlas.ingestion.pdf import extract_pdf
from atlas.ingestion.pipeline import ingest_directory, load_chunks


def make_pdf(path: Path, texts, metadata=None, encrypted=False) -> bytes:
    with fitz.open() as document:
        for text in texts:
            page = document.new_page()
            if text:
                page.insert_text((60, 60), text)
        if metadata:
            document.set_metadata(metadata)
        options = (
            {"encryption": fitz.PDF_ENCRYPT_AES_256, "owner_pw": "owner", "user_pw": "secret"}
            if encrypted else {}
        )
        document.save(path, **options)
    return path.read_bytes()


@pytest.mark.parametrize("subject", ["", "A normal PDF subject", '"a string"', "[]", "null",
                                         '{"topic":"leave"}'])
def test_ordinary_pdf_needs_no_atlas_metadata(tmp_path, subject):
    path = tmp_path / "Team_Guide.PDF"
    make_pdf(path, ["NORTHSTAR TECHNOLOGIES\nPage 1\nVacation allowance is 24 days."],
             {"subject": subject})
    metadata, pages = extract_pdf(path)
    assert metadata.title == "Team Guide"
    assert metadata.document_id.startswith("pdf-")
    assert metadata.allowed_groups == ["employees"]
    assert metadata.status == "active"
    assert "Page 1" in pages[0].text  # Don't apply demo-specific cleanup to ordinary PDFs.
    assert "NORTHSTAR TECHNOLOGIES" in pages[0].text
    assert extract_pdf(path)[0].document_id == metadata.document_id


def test_title_groups_blank_pages_and_original_page_numbers(tmp_path):
    path = tmp_path / "manual.pdf"
    make_pdf(path, ["First page.", "", "Original page three."], {"title": "Useful Manual"})
    metadata, pages = extract_pdf(path, default_groups=["engineering"])
    assert metadata.title == "Useful Manual"
    assert metadata.allowed_groups == ["engineering"]
    assert [p.page_number for p in pages] == [1, 3]
    assert [c.page_number for c in chunk_pages(metadata, pages)] == [1, 3]


def test_same_filename_different_contents_have_distinct_ids(tmp_path):
    one = tmp_path / "one"
    two = tmp_path / "two"
    one.mkdir()
    two.mkdir()
    make_pdf(one / "policy.pdf", ["First policy."])
    make_pdf(two / "policy.pdf", ["Second policy."])
    assert extract_pdf(one / "policy.pdf")[0].document_id != (
        extract_pdf(two / "policy.pdf")[0].document_id
    )


def test_existing_atlas_corpus_keeps_all_chunk_ids_and_text(tmp_path):
    expected = load_chunks(Path("data/processed/chunks.jsonl"))
    # Use only the six original demo files; real imports must not affect this check.
    source_dir = tmp_path / "source"
    source_dir.mkdir()
    for document_id in {c.document_id for c in expected if not c.document_id.startswith("pdf-")}:
        source = Path("apps/web/public/documents") / f"{document_id}.pdf"
        (source_dir / source.name).write_bytes(source.read_bytes())
    actual = ingest_directory(source_dir, tmp_path / "chunks.jsonl", default_groups=["other"])
    expected_demo = [c for c in expected if not c.document_id.startswith("pdf-")]
    assert [(c.chunk_id, c.text, c.allowed_groups) for c in actual] == [
        (c.chunk_id, c.text, c.allowed_groups) for c in expected_demo
    ]


def test_invalid_import_does_not_replace_corpus(tmp_path):
    make_pdf(tmp_path / "normal.PDF", ["Cobalt project launch is November 12."])
    output = tmp_path / "chunks.jsonl"
    chunks = ingest_directory(tmp_path, output)
    assert len(chunks) == 1
    before = output.read_bytes()
    (tmp_path / "broken.pdf").write_bytes(b"not a PDF")
    with pytest.raises(ValueError, match="broken.pdf.*readable PDF"):
        ingest_directory(tmp_path, output)
    assert output.read_bytes() == before


def test_password_empty_and_page_limit_errors(tmp_path):
    path = tmp_path / "locked.pdf"
    make_pdf(path, ["Secret"], encrypted=True)
    with pytest.raises(ValueError, match="password-protected"):
        extract_pdf(path)
    make_pdf(tmp_path / "blank.pdf", [""])
    with pytest.raises(ValueError, match="no extractable text"):
        extract_pdf(tmp_path / "blank.pdf")
    make_pdf(tmp_path / "long.pdf", ["One", "Two"])
    with pytest.raises(ValueError, match="1-page"):
        extract_pdf(tmp_path / "long.pdf", max_pages=1)


def test_mixed_scanned_pdf_is_not_silently_partially_indexed(tmp_path):
    path = tmp_path / "scanned.pdf"
    with fitz.open() as document:
        document.new_page().insert_text((60, 60), "Text on first page")
        page = document.new_page()
        image = fitz.Pixmap(fitz.csRGB, (0, 0, 50, 50), False)
        image.clear_with(255)
        page.insert_image(fitz.Rect(50, 50, 300, 300), pixmap=image)
        document.save(path)
    with pytest.raises(ValueError, match="Page 2.*OCR"):
        extract_pdf(path)


def test_malformed_atlas_metadata_is_not_made_public_by_fallback(tmp_path):
    path = tmp_path / "invalid.pdf"
    make_pdf(path, ["Restricted text"], {"subject": '{"document_id":"private"}'})
    with pytest.raises(ValueError, match="invalid Atlas metadata"):
        extract_pdf(path)


def test_additive_import_duplicate_and_concurrent_imports(tmp_path):
    contents = [make_pdf(tmp_path / f"{i}.pdf", [f"Unique policy number {i}."])
                for i in range(3)]
    output = tmp_path / "processed" / "chunks.jsonl"
    uploads = tmp_path / "uploads"

    def upload(content):
        return import_pdf(content, "My guide.pdf", output, uploads, 300)

    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(upload, contents))
    assert all(not duplicate for _, duplicate in results)
    assert len({c.document_id for c in load_chunks(output)}) == 3
    assert all(chunks[0].title == "My guide" for chunks, _ in results)
    chunks, duplicate = upload(contents[0])
    assert duplicate
    assert len(load_chunks(output)) == 3
    assert Path(chunks[0].source_path).read_bytes() == contents[0]
    assert len(list(uploads.glob("*.pdf"))) == 3


def test_failed_corpus_write_rolls_back_new_source(tmp_path, monkeypatch):
    content = make_pdf(tmp_path / "input.pdf", ["A policy"])
    output = tmp_path / "chunks.jsonl"
    output.write_text("", encoding="utf-8")

    def fail(*args):
        raise OSError("disk full")

    monkeypatch.setattr("atlas.ingestion.imports.write_chunks", fail)
    with pytest.raises(OSError, match="disk full"):
        import_pdf(content, "input.pdf", output, tmp_path / "uploads", 300)
    assert output.read_text() == ""
    assert list((tmp_path / "uploads").iterdir()) == []
