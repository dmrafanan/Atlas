from __future__ import annotations

import math
import re
from collections import Counter
from typing import Iterable, List, Sequence, Set

from atlas.models import Chunk, SearchResult

TOKEN_PATTERN = re.compile(r"[a-z0-9]+")
STOP_WORDS = {
    "a",
    "an",
    "and",
    "are",
    "do",
    "does",
    "for",
    "how",
    "i",
    "in",
    "is",
    "of",
    "on",
    "or",
    "our",
    "the",
    "to",
    "what",
    "when",
    "which",
    "who",
    "many",
    "much",
    "should",
    "under",
}

TOKEN_EXPANSIONS = {
    "cfo": ["chief", "financial", "officer"],
    "mfa": ["multi", "factor", "authentication"],
    "pto": ["paid", "time", "off"],
}


def tokenize(text: str) -> List[str]:
    tokens = TOKEN_PATTERN.findall(text.lower())
    normalized = []
    for token in tokens:
        if token in STOP_WORDS:
            continue
        if token in TOKEN_EXPANSIONS:
            normalized.extend(TOKEN_EXPANSIONS[token])
            continue
        if len(token) > 4 and token.endswith("s"):
            token = token[:-1]
        normalized.append(token)
    return normalized


class LexicalRetriever:
    """Small BM25 implementation used as an inspectable offline baseline."""

    def __init__(self, chunks: Sequence[Chunk], k1: float = 1.5, b: float = 0.75):
        self.chunks = list(chunks)
        self.k1 = k1
        self.b = b
        self.term_frequencies = [
            Counter(tokenize(f"{chunk.title} {chunk.text}")) for chunk in self.chunks
        ]
        self.document_lengths = [sum(counts.values()) for counts in self.term_frequencies]
        self.average_length = (
            sum(self.document_lengths) / len(self.document_lengths)
            if self.document_lengths
            else 0.0
        )
        self.document_frequency = Counter()
        for counts in self.term_frequencies:
            self.document_frequency.update(counts.keys())

    def _idf(self, token: str) -> float:
        total = len(self.chunks)
        containing = self.document_frequency.get(token, 0)
        return math.log(1 + (total - containing + 0.5) / (containing + 0.5))

    def search(
        self,
        query: str,
        user_groups: Iterable[str],
        top_k: int = 5,
        include_superseded: bool = False,
    ) -> List[SearchResult]:
        query_tokens = tokenize(query)
        group_set: Set[str] = set(user_groups)
        ranked = []

        for index, chunk in enumerate(self.chunks):
            if chunk.status == "superseded" and not include_superseded:
                continue
            if not group_set.intersection(chunk.allowed_groups):
                continue

            length = self.document_lengths[index]
            counts = self.term_frequencies[index]
            score = 0.0
            for token in query_tokens:
                frequency = counts.get(token, 0)
                if not frequency:
                    continue
                denominator = frequency + self.k1 * (
                    1 - self.b + self.b * length / max(self.average_length, 1)
                )
                score += self._idf(token) * (frequency * (self.k1 + 1)) / denominator

            if score > 0:
                ranked.append((score, chunk))

        ranked.sort(key=lambda item: (-item[0], item[1].chunk_id))
        return [
            SearchResult(
                chunk=chunk,
                score=round(score, 6),
                rank=rank,
                retrieval_methods=["lexical"],
                component_scores={"lexical": round(score, 6)},
            )
            for rank, (score, chunk) in enumerate(ranked[:top_k], start=1)
        ]
