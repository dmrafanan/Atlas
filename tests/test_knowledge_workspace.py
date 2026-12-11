import base64
import hashlib
import hmac
import json
import time

import fitz
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from atlas.api import main
from atlas.ingestion.pipeline import load_chunks
from atlas.storage.conversations import Conversations


def signed(user="admin", groups=None, role="admin", expires=None):
    payload = base64.urlsafe_b64encode(json.dumps({
        "sub": user, "groups": groups or ["employees"], "role": role,
        "aud": "atlas-knowledge", "exp": expires or time.time() + 90,
    }).encode()).decode().rstrip("=")
    signature = base64.urlsafe_b64encode(hmac.new(
        b"k" * 48, payload.encode(), hashlib.sha256,
    ).digest()).decode().rstrip("=")
    return {"Authorization": f"Bearer {payload}.{signature}"}


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    settings = main.settings
    for name, value in {"environment": "production", "knowledge_secret": SecretStr("k" * 48),
                        "knowledge_db_path": tmp_path / "chats.sqlite3",
                        "chunks_path": tmp_path / "chunks.jsonl",
                        "pdf_upload_dir": tmp_path / "uploads",
                        "retrieval_mode": "local_hybrid", "answer_min_lexical_score": 0.5}.items():
        monkeypatch.setattr(settings, name, value)
    return TestClient(main.app, base_url="https://knowledge.example")


def pdf(text):
    with fitz.open() as doc:
        doc.new_page().insert_text((60, 60), text)
        return doc.tobytes()


def upload(client, text="Cobalt project launch date is November 12."):
    result = client.post("/v1/documents/import?filename=Cobalt.pdf", content=pdf(text),
                         headers={**signed(), "Content-Type": "application/pdf"})
    assert result.status_code == 200, result.text
    return result.json()["document"]["document_id"]


def test_private_api_rejects_unsigned_expired_and_forged_groups(workspace):
    doc = upload(workspace)
    assert workspace.get("/v1/documents").status_code == 401
    expired = workspace.get("/v1/documents", headers=signed(expires=time.time() - 1))
    assert expired.status_code == 401
    forged = signed()
    forged["Authorization"] += "bad"
    assert workspace.get("/v1/documents", headers=forged).status_code == 401
    assert workspace.post(f"/v1/documents/{doc}/permissions", json={"groups": ["finance"]},
                          headers=signed()).status_code == 200
    agent = signed("agent", ["employees"], "agent")
    result = workspace.get("/v1/documents?user_groups=finance", headers=agent)
    assert result.json()["documents"] == []
    search = workspace.post("/v1/search",
                            json={"query": "Cobalt project", "user_groups": ["finance"]},
                            headers=agent)
    assert search.json()["results"] == []
    assert workspace.get(f"/v1/documents/{doc}/file?user_groups=finance",
                         headers=agent).status_code == 404
    assert workspace.get("/v1/evaluations/latest", headers=agent).status_code == 403
    assert workspace.post(f"/v1/documents/{doc}/permissions", json={"groups": ["employees"]},
                          headers=agent).status_code == 403


def test_saved_conversations_owner_scope_replay_and_context(workspace, monkeypatch):
    upload(workspace)
    auth = signed()
    chat = workspace.post("/v1/chats", json={"title": "Cobalt launch"}, headers=auth).json()["id"]
    payload = {"query": "What is the Cobalt project launch date?", "conversation_id": chat,
               "request_id": "first-request"}
    first = workspace.post("/v1/answer", json=payload, headers=auth)
    assert first.status_code == 200, first.text
    assert first.json()["state"] == "answered"
    assert workspace.post("/v1/answer", json=payload, headers=auth).json() == first.json()
    assert workspace.post("/v1/answer", json={**payload, "query": "Changed question"},
                          headers=auth).status_code == 409
    assert workspace.get(f"/v1/chats/{chat}", headers=signed("other")).status_code == 404
    assert workspace.get(f"/v1/chats/{chat}", headers=signed(groups=["finance"])).status_code == 404
    assert len(workspace.get(f"/v1/chats/{chat}", headers=auth).json()["turns"]) == 1
    factory = main.build_rag_service
    queries = []

    def service(settings):
        instance = factory(settings)
        ask = instance.ask

        def capture(query, groups, top_k):
            queries.append(query)
            return ask(query, groups, top_k)
        instance.ask = capture
        return instance

    monkeypatch.setattr(main, "build_rag_service", service)
    second = workspace.post("/v1/answer", json={**payload, "query": "What about its date?",
                                              "request_id": "second-request"}, headers=auth)
    assert second.status_code == 200, second.text
    assert "Cobalt project launch date" in queries[0]
    assert "What about its date?" in queries[0]
    assert workspace.delete(f"/v1/chats/{chat}", headers=signed("other")).status_code == 404
    assert workspace.delete(f"/v1/chats/{chat}", headers=auth).status_code == 200
    assert workspace.get(f"/v1/chats/{chat}", headers=auth).status_code == 404


def test_document_replacement_deletion_and_permissions_invalidate_saved_answers(workspace):
    doc = upload(workspace)
    auth = signed()
    chat = workspace.post("/v1/chats", json={"title": "Cobalt"}, headers=auth).json()["id"]
    answer = {"query": "What is the Cobalt project launch date?", "conversation_id": chat,
              "request_id": "cobalt-question"}
    assert workspace.post("/v1/answer", json=answer, headers=auth).json()["sources"]
    before = main.settings.chunks_path.read_bytes()
    invalid = workspace.post(f"/v1/documents/{doc}/replace", content=b"not pdf",
                             headers={**auth, "Content-Type": "application/pdf"})
    assert invalid.status_code == 422
    assert main.settings.chunks_path.read_bytes() == before
    new_pdf = pdf("Cobalt project launch date is December 24.")
    replaced = workspace.post(f"/v1/documents/{doc}/replace", content=new_pdf,
                              headers={**auth, "Content-Type": "application/pdf"})
    assert replaced.status_code == 200, replaced.text
    chunks = load_chunks(main.settings.chunks_path)
    assert all(c.document_id == doc for c in chunks)
    assert "December 24" in chunks[0].text
    assert len(list(main.settings.pdf_upload_dir.glob("*.pdf"))) == 1
    saved = workspace.get(f"/v1/chats/{chat}", headers=auth).json()["turns"][0]["result"]
    assert saved["sources"] == []
    assert "sources" in saved["answer"]
    assert workspace.get(f"/v1/documents/{doc}/file", headers=auth).content == new_pdf
    assert workspace.delete(f"/v1/documents/{doc}", headers=signed("agent", role="agent")) \
        .status_code == 403
    assert workspace.delete(f"/v1/documents/{doc}", headers=auth).status_code == 200
    assert workspace.get("/v1/documents", headers=auth).json()["documents"] == []
    assert workspace.get(f"/v1/documents/{doc}/file", headers=auth).status_code == 404
    assert not list(main.settings.pdf_upload_dir.glob("*.pdf"))
    events = workspace.get("/v1/knowledge/audit", headers=auth).json()["events"]
    assert {e["action"] for e in events} >= {"replace", "delete"}


def test_agent_can_open_permitted_sources_but_cannot_upload_or_delete(workspace):
    doc = upload(workspace)
    auth = signed("agent", role="agent")
    assert workspace.get(f"/v1/documents/{doc}/file", headers=auth).status_code == 200
    assert workspace.post("/v1/documents/import?filename=bad.pdf", content=pdf("Test"),
                          headers={**auth, "Content-Type": "application/pdf"}).status_code == 403


def test_turn_claim_prevents_concurrent_generation_and_failed_turn_can_retry(tmp_path):
    store = Conversations(tmp_path / "chats.sqlite3")
    chat = store.create("one", ["employees"], "Question")["id"]
    store.begin(chat, "one", ["employees"], "request-one", "Question")
    from fastapi import HTTPException
    with pytest.raises(HTTPException) as error:
        store.begin(chat, "one", ["employees"], "request-two", "Another")
    assert error.value.status_code == 409
    store.finish(chat, "request-one")
    assert store.begin(chat, "one", ["employees"], "request-one", "Question") == (None, "")


def test_local_saved_chats_are_separate_browser_sessions(workspace, monkeypatch):
    monkeypatch.setattr(main.settings, "environment", "development")
    monkeypatch.setattr(main.settings, "knowledge_secret", SecretStr(""))
    first = TestClient(main.app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000))
    other = TestClient(main.app, base_url="http://127.0.0.1", client=("127.0.0.1", 50001))
    chat = first.post("/v1/chats", json={"title": "Local"}).json()["id"]
    assert first.get(f"/v1/chats/{chat}").status_code == 200
    assert other.get(f"/v1/chats/{chat}").status_code == 404
