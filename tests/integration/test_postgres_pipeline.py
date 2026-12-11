import os

import pytest

from atlas.config import Settings
from atlas.service import build_rag_service
from atlas.storage.postgres import PostgresKnowledgeStore

pytestmark = pytest.mark.skipif(
    os.getenv("ATLAS_RUN_POSTGRES_TESTS") != "1",
    reason="Set ATLAS_RUN_POSTGRES_TESTS=1 with the project database running",
)


def postgres_settings() -> Settings:
    return Settings(
        retrieval_mode="postgres_hybrid",
        embedding_provider="hashing",
        embedding_model="hashing-v1",
        embedding_dimensions=256,
        generation_provider="extractive",
    )


def test_postgres_store_is_healthy() -> None:
    settings = postgres_settings()
    store = PostgresKnowledgeStore(
        settings.database_url,
        embedding_dimensions=settings.embedding_dimensions,
    )

    assert store.ping()


def test_postgres_document_catalog_enforces_acl() -> None:
    settings = postgres_settings()
    store = PostgresKnowledgeStore(
        settings.database_url,
        embedding_dimensions=settings.embedding_dimensions,
    )

    employee_documents = store.list_documents(["employees"])
    engineering_documents = store.list_documents(["employees", "engineering"])

    assert "production-deployment-runbook-2026" not in {
        document.document_id for document in employee_documents
    }
    assert "production-deployment-runbook-2026" in {
        document.document_id for document in engineering_documents
    }


def test_postgres_pipeline_answers_and_validates_citation() -> None:
    service = build_rag_service(postgres_settings())

    response = service.ask(
        "Who approves a purchase over USD 10000?",
        ["employees"],
    )

    assert response.state == "answered"
    assert response.citation_validation.valid
    assert response.sources[0].document_id == "expense-policy-2026"
    assert response.sources[0].page_number == 2


def test_postgres_pipeline_enforces_acl_and_refuses() -> None:
    service = build_rag_service(postgres_settings())

    response = service.ask(
        "What is the production rollback threshold?",
        ["finance"],
    )

    assert response.state == "insufficient_evidence"
    assert response.sources == []


def test_postgres_saved_evidence_rechecks_exact_quote_and_current_access():
    settings = postgres_settings()
    response = build_rag_service(settings).ask(
        "Who approves a purchase over USD 10000?", ["employees"]
    )
    store = PostgresKnowledgeStore(settings.database_url, settings.embedding_dimensions)
    sources = [s.model_dump() for s in response.sources]
    assert sources
    assert store.sources_are_current(sources, ["employees"])
    assert not store.sources_are_current(sources, [])
    assert not store.sources_are_current(
        [{**sources[0], "quote": "An invented quotation"}], ["employees"]
    )
