from __future__ import annotations

from datetime import datetime, timezone
from time import perf_counter
from typing import Optional
from uuid import uuid4

from atlas.config import Settings, get_settings
from atlas.generation.citations import validate_citations
from atlas.generation.extractive import AnswerGenerator, build_answer_generator
from atlas.ingestion.pipeline import load_chunks
from atlas.models import AnswerMetadata, AnswerResponse, AnswerSource
from atlas.providers.embeddings import EmbeddingProvider, build_embedding_provider
from atlas.retrieval.hybrid import LocalHybridRetriever, PostgresHybridRetriever
from atlas.storage.postgres import PostgresKnowledgeStore


class CitationValidationError(RuntimeError):
    pass


class RAGService:
    def __init__(
        self,
        retriever,
        answer_generator: AnswerGenerator,
    ):
        self.retriever = retriever
        self.answer_generator = answer_generator

    def ask(self, query: str, user_groups, top_k: int = 5) -> AnswerResponse:
        request_id = f"rag_{uuid4().hex[:16]}"
        started_at = perf_counter()
        results = self.retriever.search(query, user_groups, top_k=top_k)
        answer = self.answer_generator.generate(query, results)
        retrieved_chunks = [result.chunk for result in results]
        validation = validate_citations(answer, retrieved_chunks, user_groups)
        if not validation.valid:
            raise CitationValidationError("; ".join(validation.errors))

        chunks_by_id = {chunk.chunk_id: chunk for chunk in retrieved_chunks}
        sources = []
        for citation in answer.citations:
            chunk = chunks_by_id[citation.chunk_id]
            exact_quote = citation.quote or (
                answer.answer
                if answer.answer in " ".join(chunk.text.split())
                else " ".join(chunk.text.split())[:500]
            )
            sources.append(
                AnswerSource(
                    chunk_id=chunk.chunk_id,
                    document_id=chunk.document_id,
                    title=chunk.title,
                    version=chunk.version,
                    page_number=chunk.page_number,
                    quote=exact_quote,
                )
            )

        latency_ms = round((perf_counter() - started_at) * 1000, 2)
        return AnswerResponse(
            query=query,
            state=answer.state,
            answer=answer.answer,
            citations=answer.citations,
            sources=sources,
            retrieval_pipeline=self.retriever.pipeline_name,
            generation_provider=self.answer_generator.provider_name,
            citation_validation=validation,
            metadata=AnswerMetadata(
                request_id=request_id,
                retrieved_count=len(results),
                top_k=top_k,
                latency_ms=latency_ms,
                completed_at=datetime.now(timezone.utc),
            ),
        )


def build_rag_service(settings: Optional[Settings] = None) -> RAGService:
    settings = settings or get_settings()
    embedding_provider: EmbeddingProvider = build_embedding_provider(
        settings.embedding_provider,
        settings.embedding_dimensions,
        settings.embedding_model,
    )

    if settings.retrieval_mode == "local_hybrid":
        chunks = load_chunks(settings.chunks_path)
        retriever = LocalHybridRetriever(
            chunks,
            embedding_provider,
            candidate_k=settings.retrieval_candidate_k,
            rrf_k=settings.rrf_k,
        )
    elif settings.retrieval_mode == "postgres_hybrid":
        store = PostgresKnowledgeStore(
            settings.database_url,
            embedding_dimensions=settings.embedding_dimensions,
        )
        retriever = PostgresHybridRetriever(
            store,
            embedding_provider,
            candidate_k=settings.retrieval_candidate_k,
            rrf_k=settings.rrf_k,
        )
    else:
        raise ValueError(f"Unsupported retrieval mode: {settings.retrieval_mode}")

    answer_generator = build_answer_generator(
        settings.generation_provider,
        settings.answer_min_lexical_score,
        settings.answer_min_keyword_score,
        settings=settings,
    )
    return RAGService(retriever, answer_generator)
