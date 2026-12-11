"""Opt-in tests run the real model, rather than substituting synthetic vectors."""

import os

import pytest
from fastapi.testclient import TestClient

from atlas.api.main import app, settings
from atlas.providers.embeddings import build_embedding_provider
from atlas.retrieval.hybrid import LocalHybridRetriever
from atlas.retrieval.lexical import LexicalRetriever

pytestmark = pytest.mark.skipif(
    os.getenv("ATLAS_RUN_SEMANTIC_TESTS") != "1",
    reason="Set ATLAS_RUN_SEMANTIC_TESTS=1 with the semantic model installed/cached",
)


@pytest.fixture
def semantic_provider():
    return build_embedding_provider(
        "sentence_transformers", 384, "sentence-transformers/all-MiniLM-L6-v2"
    )


def test_real_semantic_search_finds_passage_without_shared_words(
    employee_chunk, restricted_chunk, semantic_provider,
) -> None:
    leave_chunk = employee_chunk.model_copy(update={
        "title": "Benefits",
        "text": "Staff members receive twenty days of annual leave.",
    })
    distractor = restricted_chunk.model_copy(update={"allowed_groups": ["employees"]})
    query = "How much vacation can I take?"
    chunks = [leave_chunk, distractor]

    assert LexicalRetriever(chunks).search(query, ["employees"]) == []
    retriever = LocalHybridRetriever(chunks, semantic_provider)
    results = retriever.search(query, ["employees"])

    assert results[0].chunk.chunk_id == leave_chunk.chunk_id
    assert results[0].retrieval_methods == ["dense"]
    # Cosine scores are not calibrated probabilities; the relevant passage must
    # outrank an unrelated passage by a margin, rather than pass an arbitrary cutoff.
    assert results[0].component_scores["dense"] > results[1].component_scores["dense"] + 0.1
    assert retriever.search(query, ["finance"]) == []


def test_real_semantic_search_filters_historical_chunks(employee_chunk, semantic_provider) -> None:
    historical = employee_chunk.model_copy(update={"status": "superseded"})
    retriever = LocalHybridRetriever([historical], semantic_provider)

    assert retriever.search("paid sick leave", ["employees"]) == []
    assert retriever.search("paid sick leave", ["employees"], include_superseded=True)


def test_search_api_uses_configured_semantic_model(monkeypatch) -> None:
    monkeypatch.setattr(settings, "embedding_provider", "sentence_transformers")
    monkeypatch.setattr(settings, "embedding_model", "sentence-transformers/all-MiniLM-L6-v2")
    monkeypatch.setattr(settings, "embedding_dimensions", 384)
    client = TestClient(app)

    response = client.post("/v1/search", json={
        "query": "How much vacation can I take?", "user_groups": ["employees"],
    })
    assert response.status_code == 200
    result = response.json()["results"][0]
    assert result["document_id"] == "employee-handbook-2026"
    assert "dense" in result["retrieval_methods"]
    assert client.get("/health").json()["embedding_dimensions"] == 384
