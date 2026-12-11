from atlas.retrieval.evaluation import recall_at_k, reciprocal_rank


def test_recall_at_k_counts_unique_relevant_sources() -> None:
    retrieved = [("doc-a", 1), ("doc-x", 1), ("doc-b", 2)]
    relevant = [("doc-a", 1), ("doc-b", 2)]

    assert recall_at_k(retrieved, relevant, 1) == 0.5
    assert recall_at_k(retrieved, relevant, 3) == 1.0


def test_reciprocal_rank_uses_first_relevant_result() -> None:
    retrieved = [("doc-x", 1), ("doc-a", 1), ("doc-b", 2)]
    relevant = [("doc-a", 1), ("doc-b", 2)]

    assert reciprocal_rank(retrieved, relevant) == 0.5
