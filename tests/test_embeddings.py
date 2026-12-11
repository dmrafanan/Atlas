import math
from unittest.mock import Mock

import pytest

from atlas.providers.embeddings import (
    HashingEmbeddingProvider,
    SentenceTransformerEmbeddingProvider,
)


def test_hashing_embeddings_are_deterministic_and_normalized() -> None:
    provider = HashingEmbeddingProvider(dimensions=64)

    first = provider.embed_query("production rollback threshold")
    second = provider.embed_query("production rollback threshold")

    assert first == second
    assert len(first) == 64
    assert math.isclose(math.sqrt(sum(value * value for value in first)), 1.0)


def test_hashing_embedding_preserves_term_similarity() -> None:
    provider = HashingEmbeddingProvider(dimensions=256)
    query = provider.embed_query("paid sick leave days")
    relevant = provider.embed_query("employees receive paid sick leave days")
    unrelated = provider.embed_query("production credential rotation")

    relevant_score = sum(a * b for a, b in zip(query, relevant))
    unrelated_score = sum(a * b for a, b in zip(query, unrelated))

    assert relevant_score > unrelated_score


def test_semantic_provider_covers_long_text_and_invalidates_changed_content(monkeypatch) -> None:
    model = Mock()
    model.get_sentence_embedding_dimension.return_value = 2
    model.max_seq_length = 5
    model.tokenizer.num_special_tokens_to_add.return_value = 2
    model.tokenizer.encode.side_effect = lambda text, **kwargs: text.split()
    model.tokenizer.decode.side_effect = lambda tokens, **kwargs: " ".join(tokens)
    model.encode.side_effect = lambda passages, **kwargs: [
        [0.0, 1.0] if "vacation" in passage else [1.0, 0.0] for passage in passages
    ]
    monkeypatch.setattr("atlas.providers.embeddings._load_sentence_transformer", lambda _: model)
    provider = SentenceTransformerEmbeddingProvider(2, "test-model")

    first = provider.embed_documents(["one two three vacation"])[0]
    assert first == pytest.approx([3 / math.sqrt(10), 1 / math.sqrt(10)])
    assert model.encode.call_args.args[0] == ["one two three", "vacation"]
    assert provider.embed_query("one two three vacation") == first
    assert model.encode.call_count == 1
    assert provider.embed_query("vacation") == [0.0, 1.0]
    assert model.encode.call_count == 2


def test_semantic_provider_rejects_wrong_dimensions(monkeypatch) -> None:
    model = Mock()
    model.get_sentence_embedding_dimension.return_value = 384
    monkeypatch.setattr("atlas.providers.embeddings._load_sentence_transformer", lambda _: model)

    with pytest.raises(ValueError, match="outputs 384 dimensions"):
        SentenceTransformerEmbeddingProvider(256, "test-model").embed_query("vacation")


def test_semantic_provider_handles_empty_inputs_without_loading_model(monkeypatch) -> None:
    loader = Mock(side_effect=AssertionError("Empty inputs should not load the model"))
    monkeypatch.setattr("atlas.providers.embeddings._load_sentence_transformer", loader)
    provider = SentenceTransformerEmbeddingProvider(384, "test-model")

    assert provider.embed_documents([]) == []
    assert provider.embed_query("   ") == [0.0] * 384
