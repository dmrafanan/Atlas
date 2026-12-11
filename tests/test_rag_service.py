from atlas.generation.extractive import ExtractiveAnswerGenerator
from atlas.providers.embeddings import HashingEmbeddingProvider
from atlas.retrieval.hybrid import LocalHybridRetriever
from atlas.service import RAGService


def build_service(employee_chunk, restricted_chunk) -> RAGService:
    retriever = LocalHybridRetriever(
        [employee_chunk, restricted_chunk],
        HashingEmbeddingProvider(dimensions=64),
    )
    return RAGService(
        retriever,
        ExtractiveAnswerGenerator(minimum_lexical_score=0.5),
    )


def test_service_returns_validated_source(employee_chunk, restricted_chunk) -> None:
    service = build_service(employee_chunk, restricted_chunk)

    response = service.ask("How many paid sick leave days?", ["employees"])

    assert response.state == "answered"
    assert response.citation_validation.valid
    assert response.sources[0].chunk_id == employee_chunk.chunk_id


def test_service_refuses_unanswerable_question(employee_chunk, restricted_chunk) -> None:
    service = build_service(employee_chunk, restricted_chunk)

    response = service.ask("Does Northstar provide pet insurance?", ["employees"])

    assert response.state == "insufficient_evidence"
    assert response.citations == []
    assert response.sources == []


def test_service_does_not_leak_restricted_source(employee_chunk, restricted_chunk) -> None:
    service = build_service(employee_chunk, restricted_chunk)

    response = service.ask("What is the production rollback threshold?", ["finance"])

    assert response.state == "insufficient_evidence"
    assert response.sources == []
