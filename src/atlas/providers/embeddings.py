from __future__ import annotations

import hashlib
import math
from collections import Counter
from functools import lru_cache
from threading import RLock
from typing import List, Protocol, Sequence

from atlas.retrieval.lexical import tokenize


class EmbeddingProvider(Protocol):
    @property
    def model_name(self) -> str: ...

    @property
    def dimensions(self) -> int: ...

    def embed_documents(self, texts: Sequence[str]) -> List[List[float]]: ...

    def embed_query(self, text: str) -> List[float]: ...


class HashingEmbeddingProvider:
    """Deterministic local dense baseline with no model or network dependency.

    This is feature hashing, not a semantic language model. It preserves the
    original baseline for reproducible comparisons with trained embeddings.
    """

    def __init__(self, dimensions: int = 256, model_name: str = "hashing-v1"):
        if dimensions < 32:
            raise ValueError("Hashing embeddings require at least 32 dimensions")
        self._dimensions = dimensions
        self._model_name = f"{model_name}-{dimensions}"

    @property
    def model_name(self) -> str:
        return self._model_name

    @property
    def dimensions(self) -> int:
        return self._dimensions

    def _embed(self, text: str) -> List[float]:
        vector = [0.0] * self.dimensions
        frequencies = Counter(tokenize(text))
        for token, count in frequencies.items():
            digest = hashlib.blake2b(token.encode("utf-8"), digest_size=8).digest()
            index = int.from_bytes(digest[:4], "big") % self.dimensions
            sign = 1.0 if digest[4] & 1 else -1.0
            vector[index] += sign * (1.0 + math.log(count))

        norm = math.sqrt(sum(value * value for value in vector))
        if norm:
            vector = [value / norm for value in vector]
        return vector

    def embed_documents(self, texts: Sequence[str]) -> List[List[float]]:
        return [self._embed(text) for text in texts]

    def embed_query(self, text: str) -> List[float]:
        return self._embed(text)


class EmbeddingUnavailableError(RuntimeError):
    """The configured semantic model or its optional runtime is unavailable."""


@lru_cache(maxsize=2)
def _load_sentence_transformer(model_name: str):
    try:
        from sentence_transformers import SentenceTransformer
    except ImportError as exc:
        raise EmbeddingUnavailableError(
            'Semantic embeddings require `python -m pip install -e ".[rag]"`.'
        ) from exc
    try:
        # CPU works on development machines without requiring a GPU. Model files
        # are downloaded on first use and reused from Hugging Face's local cache.
        return SentenceTransformer(model_name, device="cpu", trust_remote_code=False)
    except OSError as exc:
        raise EmbeddingUnavailableError(
            f"Could not load semantic embedding model '{model_name}'. "
            "Allow its initial download or populate the Hugging Face model cache."
        ) from exc


class SentenceTransformerEmbeddingProvider:
    """Learned semantic vectors, with whole-page coverage and bounded reuse."""

    def __init__(self, dimensions: int, model_name: str):
        self._dimensions = dimensions
        self._model_name = model_name
        self._lock = RLock()
        # Text is part of the cache key: editing a chunk cannot reuse its old vector.
        self._embed_cached = lru_cache(maxsize=4096)(self._embed)

    @property
    def model_name(self) -> str:
        # Pooling is part of the embedding identity; raw/truncated model vectors
        # must not be mixed with the window-pooled vectors in a persisted index.
        return f"{self._model_name}:window-mean-v1"

    @property
    def dimensions(self) -> int:
        return self._dimensions

    def _embed(self, text: str) -> tuple:
        if not text.strip():
            return (0.0,) * self.dimensions
        model = _load_sentence_transformer(self._model_name)
        actual_dimensions = model.get_sentence_embedding_dimension()
        if actual_dimensions != self.dimensions:
            raise ValueError(
                f"Model '{self._model_name}' outputs {actual_dimensions} dimensions, "
                f"but ATLAS_EMBEDDING_DIMENSIONS={self.dimensions}."
            )

        tokenizer = model.tokenizer
        token_ids = tokenizer.encode(text, add_special_tokens=False, truncation=False)
        window_size = model.max_seq_length - tokenizer.num_special_tokens_to_add(pair=False)
        if window_size <= 0:
            raise ValueError("Embedding model must allow at least one content token")
        windows = [
            token_ids[start:start + window_size]
            for start in range(0, len(token_ids), window_size)
        ]
        if not windows:
            return (0.0,) * self.dimensions

        # A PDF page may exceed MiniLM's context. Encode every token window, then
        # pool by window length so text after the first 256 tokens is represented.
        passages = [tokenizer.decode(window, skip_special_tokens=True) for window in windows]
        vectors = model.encode(
            passages,
            batch_size=32,
            normalize_embeddings=True,
            convert_to_numpy=True,
            show_progress_bar=False,
        )
        pooled = [
            sum(float(vector[index]) * len(window) for vector, window in zip(vectors, windows))
            for index in range(self.dimensions)
        ]
        norm = math.sqrt(sum(value * value for value in pooled))
        return tuple(value / norm for value in pooled) if norm else tuple(pooled)

    def embed_documents(self, texts: Sequence[str]) -> List[List[float]]:
        # API requests rebuild retrievers. Cache the model and content vectors so
        # repeated requests do not re-run the transformer over unchanged pages.
        with self._lock:
            return [list(self._embed_cached(text)) for text in texts]

    def embed_query(self, text: str) -> List[float]:
        return self.embed_documents([text])[0]


@lru_cache(maxsize=8)
def build_embedding_provider(
    provider_name: str,
    dimensions: int,
    model_name: str,
) -> EmbeddingProvider:
    if provider_name == "hashing":
        return HashingEmbeddingProvider(dimensions=dimensions, model_name=model_name)
    if provider_name == "sentence_transformers":
        return SentenceTransformerEmbeddingProvider(dimensions=dimensions, model_name=model_name)
    raise ValueError(f"Unsupported embedding provider '{provider_name}'.")
