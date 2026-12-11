from pathlib import Path

import fitz
import pytest
from fastapi.testclient import TestClient

from atlas.api.main import app, settings
from atlas.ingestion.pipeline import load_chunks


@pytest.fixture
def local_app(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "chunks_path", tmp_path / "chunks.jsonl")
    monkeypatch.setattr(settings, "pdf_upload_dir", tmp_path / "uploads")
    monkeypatch.setattr(settings, "retrieval_mode", "local_hybrid")
    monkeypatch.setattr(settings, "environment", "development")
    # BM25 scores are lower in this deliberately tiny one-sentence corpus.
    monkeypatch.setattr(settings, "answer_min_lexical_score", 0.5)
    return TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000))


def pdf_bytes(text="Cobalt project launch date is November 12."):
    with fitz.open() as document:
        document.new_page().insert_text((60, 60), text)
        return document.tobytes()


def upload(client, content, name="Project_Guide.pdf", **kwargs):
    return client.post("/v1/documents/import", params={"filename": name}, content=content,
                       headers={"Content-Type": "application/pdf"}, **kwargs)


def test_upload_catalog_search_answer_and_cited_original_pdf(local_app):
    content = pdf_bytes()
    assert local_app.get("/health").json()["pdf_import_enabled"]
    response = upload(local_app, content)
    assert response.status_code == 200
    imported = response.json()
    assert not imported["already_imported"]
    document_id = imported["document"]["document_id"]
    assert local_app.get("/v1/documents").json()["total_documents"] == 1
    result = local_app.post("/v1/search", json={"query": "Cobalt project launch date"})
    assert result.json()["results"][0]["document_id"] == document_id
    answer = local_app.post("/v1/answer", json={"query": "What is the Cobalt project launch date?"})
    assert answer.status_code == 200
    assert answer.json()["state"] == "answered"
    assert answer.json()["citation_validation"]["valid"]
    assert answer.json()["sources"][0]["page_number"] == 1
    source = local_app.get(f"/v1/documents/{document_id}/file")
    assert source.status_code == 200
    assert source.content == content
    assert source.headers["cache-control"] == "no-store"
    assert upload(local_app, content).json()["already_imported"]
    assert local_app.get("/v1/documents").json()["total_chunks"] == 1


def test_upload_preserves_existing_knowledge(local_app):
    upload(local_app, pdf_bytes())
    response = upload(local_app, pdf_bytes("Aurora budget is 7200 pesos."), "Finance.pdf")
    assert response.status_code == 200
    assert local_app.get("/v1/documents").json()["total_documents"] == 2


def test_rejects_invalid_oversize_and_scanned_pdf_without_changing_corpus(local_app, monkeypatch):
    upload(local_app, pdf_bytes())
    original = settings.chunks_path.read_bytes()
    assert upload(local_app, b"not pdf").status_code == 422
    assert upload(local_app, b"").status_code == 422
    assert upload(local_app, pdf_bytes(), "notes.txt").status_code == 422
    monkeypatch.setattr(settings, "pdf_max_upload_bytes", 10)
    assert upload(local_app, pdf_bytes()).status_code == 413
    assert settings.chunks_path.read_bytes() == original
    assert len(list(settings.pdf_upload_dir.glob("*.pdf"))) == 1


def test_source_pdf_requires_matching_access_scope(local_app):
    with fitz.open() as document:
        document.new_page().insert_text((60, 60), "Private engineering guide")
        document.set_metadata({"subject": (
            '{"document_id":"restricted","title":"Engineering","version":"1",'
            '"effective_date":"2026-01-01","status":"active","allowed_groups":"engineering"}'
        )})
        response = upload(local_app, document.tobytes())
    assert response.status_code == 200
    assert local_app.get("/v1/documents/restricted/file").status_code == 404
    assert local_app.get("/v1/documents/restricted/file?user_groups=engineering").status_code == 200
    assert local_app.get("/v1/documents/unknown/file").status_code == 404


@pytest.mark.parametrize("base_url,client_host,origin", [
    ("http://127.0.0.1", "192.168.1.5", None),
    ("http://evil.example", "127.0.0.1", None),
    ("http://127.0.0.1", "127.0.0.1", "https://evil.example"),
])
def test_remote_or_untrusted_browser_cannot_import(local_app, base_url, client_host, origin):
    client = TestClient(app, base_url=base_url, client=(client_host, 50000))
    headers = {"Content-Type": "application/pdf", "X-Forwarded-For": "127.0.0.1"}
    if origin:
        headers["Origin"] = origin
    response = client.post("/v1/documents/import?filename=test.pdf", content=pdf_bytes(),
                           headers=headers)
    assert response.status_code == 403
    assert not settings.chunks_path.exists()


@pytest.mark.parametrize("setting,value", [("environment", "production"),
                                          ("retrieval_mode", "postgres_hybrid")])
def test_import_disabled_outside_local_development(local_app, monkeypatch, setting, value):
    monkeypatch.setattr(settings, setting, value)
    assert not local_app.get("/health").json()["pdf_import_enabled"]
    assert upload(local_app, pdf_bytes()).status_code == 403


def test_pdf_file_route_does_not_accept_paths(local_app):
    assert local_app.get("/v1/documents/..%2F.env/file").status_code == 404


def test_corpus_file_points_only_to_saved_pdf(local_app):
    upload(local_app, pdf_bytes(), "../../secret.pdf")
    chunks = load_chunks(settings.chunks_path)
    assert Path(chunks[0].source_path).parent == settings.pdf_upload_dir.resolve()
    assert not (settings.pdf_upload_dir.parent / "secret.pdf").exists()
