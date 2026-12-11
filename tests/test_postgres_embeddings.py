from unittest.mock import Mock

import pytest

from atlas.storage.postgres import PostgresKnowledgeStore


def test_dimension_change_rejects_partial_corpus_before_deleting_vectors() -> None:
    store = object.__new__(PostgresKnowledgeStore)
    store.embedding_dimensions = 384
    connection = Mock()
    connection.execute.return_value.scalar_one.return_value = "vector(256)"
    connection.execute.return_value.scalars.return_value = ["included", "missing"]

    with pytest.raises(ValueError, match="every stored chunk"):
        store._prepare_embedding_dimensions(connection, {"included"})

    statements = [str(call.args[0]) for call in connection.execute.call_args_list]
    assert not any("DELETE" in statement or "ALTER TABLE" in statement for statement in statements)


def test_semantic_query_limits_candidates_to_matching_embedding_model() -> None:
    store = object.__new__(PostgresKnowledgeStore)
    store.embedding_dimensions = 384
    connection = Mock()
    store.engine = Mock()
    store.engine.connect.return_value.__enter__ = Mock(return_value=connection)
    store.engine.connect.return_value.__exit__ = Mock(return_value=False)
    connection.execute.return_value.fetchall.return_value = []

    assert store.semantic_search(
        [0.0] * 384, ["employees"], 5, embedding_model="new-model:window-mean-v1",
    ) == []
    statement, parameters = connection.execute.call_args.args
    assert "c.embedding_model = :embedding_model" in str(statement)
    assert parameters["embedding_model"] == "new-model:window-mean-v1"
    assert parameters["user_groups"] == ["employees"]
