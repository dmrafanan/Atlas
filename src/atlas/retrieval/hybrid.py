from __future__ import annotations

import math
from typing import Dict, Iterable, List, Sequence, Set

from atlas.models import Chunk, SearchResult
from atlas.providers.embeddings import EmbeddingProvider
from atlas.retrieval.lexical import LexicalRetriever
from atlas.storage.postgres import PostgresKnowledgeStore


def cosine_similarity(left: Sequence[float], right: Sequence[float]) -> float:
    if len(left) != len(right):
        raise ValueError("Vectors must have the same dimensions")
    left_norm = math.sqrt(sum(value * value for value in left))
    right_norm = math.sqrt(sum(value * value for value in right))
    if not left_norm or not right_norm:
        return 0.0
    return sum(a * b for a, b in zip(left, right)) / (left_norm * right_norm)


class DenseRetriever:
    def __init__(self, chunks: Sequence[Chunk], embedding_provider: EmbeddingProvider):
        self.chunks = list(chunks)
        self.embedding_provider = embedding_provider
        self.embeddings = embedding_provider.embed_documents(
            [f"{chunk.title}\n{chunk.text}" for chunk in self.chunks]
        )

    def search(
        self,
        query: str,
        user_groups: Iterable[str],
        top_k: int = 5,
        include_superseded: bool = False,
    ) -> List[SearchResult]:
        query_embedding = self.embedding_provider.embed_query(query)
        group_set: Set[str] = set(user_groups)
        scored = []
        for chunk, embedding in zip(self.chunks, self.embeddings):
            if chunk.status == "superseded" and not include_superseded:
                continue
            if not group_set.intersection(chunk.allowed_groups):
                continue
            score = cosine_similarity(query_embedding, embedding)
            if score > 0:
                scored.append((score, chunk))

        scored.sort(key=lambda item: (-item[0], item[1].chunk_id))
        return [
            SearchResult(
                chunk=chunk,
                score=round(score, 6),
                rank=rank,
                retrieval_methods=["dense"],
                component_scores={"dense": round(score, 6)},
            )
            for rank, (score, chunk) in enumerate(scored[:top_k], start=1)
        ]


def reciprocal_rank_fusion(
    ranked_lists: Dict[str, Sequence[SearchResult]],
    top_k: int,
    rrf_k: int = 60,
) -> List[SearchResult]:
    fused_scores: Dict[str, float] = {}
    chunks: Dict[str, Chunk] = {}
    methods: Dict[str, List[str]] = {}
    components: Dict[str, Dict[str, float]] = {}

    for method, results in ranked_lists.items():
        for rank, result in enumerate(results, start=1):
            chunk_id = result.chunk.chunk_id
            chunks[chunk_id] = result.chunk
            fused_scores[chunk_id] = fused_scores.get(chunk_id, 0.0) + 1.0 / (rrf_k + rank)
            methods.setdefault(chunk_id, []).append(method)
            components.setdefault(chunk_id, {})[method] = result.score

    ordered = sorted(
        fused_scores,
        key=lambda chunk_id: (-fused_scores[chunk_id], chunk_id),
    )
    return [
        SearchResult(
            chunk=chunks[chunk_id],
            score=round(fused_scores[chunk_id], 8),
            rank=rank,
            retrieval_methods=methods[chunk_id],
            component_scores=components[chunk_id],
        )
        for rank, chunk_id in enumerate(ordered[:top_k], start=1)
    ]


class LocalHybridRetriever:
    pipeline_name = "local_hybrid_rrf"

    def __init__(
        self,
        chunks: Sequence[Chunk],
        embedding_provider: EmbeddingProvider,
        candidate_k: int = 20,
        rrf_k: int = 60,
    ):
        self.lexical = LexicalRetriever(chunks)
        self.dense = DenseRetriever(chunks, embedding_provider)
        self.candidate_k = candidate_k
        self.rrf_k = rrf_k

    def search(
        self,
        query: str,
        user_groups: Iterable[str],
        top_k: int = 5,
        include_superseded: bool = False,
    ) -> List[SearchResult]:
        lexical = self.lexical.search(
            query,
            user_groups,
            top_k=self.candidate_k,
            include_superseded=include_superseded,
        )
        dense = self.dense.search(
            query,
            user_groups,
            top_k=self.candidate_k,
            include_superseded=include_superseded,
        )
        return reciprocal_rank_fusion(
            {"lexical": lexical, "dense": dense},
            top_k=top_k,
            rrf_k=self.rrf_k,
        )


class PostgresHybridRetriever:
    pipeline_name = "postgres_pgvector_fts_rrf"

    def __init__(
        self,
        store: PostgresKnowledgeStore,
        embedding_provider: EmbeddingProvider,
        candidate_k: int = 20,
        rrf_k: int = 60,
    ):
        self.store = store
        self.embedding_provider = embedding_provider
        self.candidate_k = candidate_k
        self.rrf_k = rrf_k

    def search(
        self,
        query: str,
        user_groups: Iterable[str],
        top_k: int = 5,
        include_superseded: bool = False,
    ) -> List[SearchResult]:
        query_embedding = self.embedding_provider.embed_query(query)
        keyword = self.store.keyword_search(
            query,
            user_groups,
            top_k=self.candidate_k,
            include_superseded=include_superseded,
        )
        dense = self.store.semantic_search(
            query_embedding,
            user_groups,
            top_k=self.candidate_k,
            include_superseded=include_superseded,
            embedding_model=self.embedding_provider.model_name,
        )
        return reciprocal_rank_fusion(
            {"keyword": keyword, "dense": dense},
            top_k=top_k,
            rrf_k=self.rrf_k,
        )
