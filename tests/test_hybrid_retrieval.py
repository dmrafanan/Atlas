from atlas.providers.embeddings import HashingEmbeddingProvider
from atlas.retrieval.hybrid import LocalHybridRetriever, reciprocal_rank_fusion
from atlas.retrieval.lexical import LexicalRetriever


def test_rrf_rewards_chunks_found_by_both_retrievers(employee_chunk, restricted_chunk) -> None:
    lexical = LexicalRetriever([employee_chunk, restricted_chunk]).search(
        "paid sick leave", ["employees"], top_k=5
    )
    dense_like = lexical

    fused = reciprocal_rank_fusion(
        {"lexical": lexical, "dense": dense_like},
        top_k=5,
    )

    assert fused[0].chunk.chunk_id == employee_chunk.chunk_id
    assert fused[0].retrieval_methods == ["lexical", "dense"]


def test_local_hybrid_retrieval_enforces_acl(employee_chunk, restricted_chunk) -> None:
    retriever = LocalHybridRetriever(
        [employee_chunk, restricted_chunk],
        HashingEmbeddingProvider(dimensions=64),
    )

    results = retriever.search("production rollback threshold", ["finance"])

    assert all(result.chunk.document_id != restricted_chunk.document_id for result in results)
