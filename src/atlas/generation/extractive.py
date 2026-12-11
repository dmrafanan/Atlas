from __future__ import annotations

import re
from typing import TYPE_CHECKING, List, Optional, Protocol, Sequence, Tuple

from atlas.models import Citation, GroundedAnswer, SearchResult
from atlas.retrieval.lexical import tokenize
from atlas.security.content import contains_prompt_injection

if TYPE_CHECKING:
    from atlas.config import Settings


WEAK_EVIDENCE_TERMS = {
    "available",
    "company",
    "employee",
    "get",
    "northstar",
    "policy",
    "provide",
    "receive",
}

TOPIC_QUALIFIERS = {
    "available",
    "calendar",
    "confirmed",
    "current",
    "engineering",
    "eligible",
    "standard",
}


class AnswerGenerator(Protocol):
    @property
    def provider_name(self) -> str: ...

    def generate(self, query: str, results: Sequence[SearchResult]) -> GroundedAnswer: ...


class ExtractiveAnswerGenerator:
    """Deterministic offline answer path for baseline and API-free runs."""

    def __init__(
        self,
        minimum_lexical_score: float = 2.0,
        minimum_keyword_score: float = 0.02,
    ):
        self.minimum_lexical_score = minimum_lexical_score
        self.minimum_keyword_score = minimum_keyword_score

    @property
    def provider_name(self) -> str:
        return "extractive"

    @staticmethod
    def _sentences(text: str) -> List[str]:
        flattened = " ".join(line.strip() for line in text.splitlines() if line.strip())
        return [
            sentence.strip()
            for sentence in re.split(r"(?<=[.!?])\s+", flattened)
            if sentence.strip()
        ]

    @staticmethod
    def _topic_tokens(query_tokens: set) -> set:
        return {
            token
            for token in query_tokens - WEAK_EVIDENCE_TERMS - TOPIC_QUALIFIERS
            if len(token) >= 7
        }

    def _best_evidence_result(
        self,
        query_tokens: set,
        results: Sequence[SearchResult],
    ) -> SearchResult:
        topic_tokens = self._topic_tokens(query_tokens)

        def evidence_rank(result: SearchResult):
            evidence_tokens = set(tokenize(result.chunk.text))
            return (
                len(topic_tokens.intersection(evidence_tokens)),
                len(query_tokens.intersection(evidence_tokens)),
                -result.rank,
            )

        return max(results[:3], key=evidence_rank)

    def _has_enough_evidence(
        self,
        query_tokens: set,
        result: SearchResult,
    ) -> bool:
        lexical_score = result.component_scores.get("lexical", 0.0)
        keyword_score = result.component_scores.get("keyword", 0.0)
        evidence_tokens = set(tokenize(result.chunk.text))
        overlap = query_tokens.intersection(evidence_tokens)
        coverage = len(overlap) / max(len(query_tokens), 1)
        specific_query_tokens = query_tokens - WEAK_EVIDENCE_TERMS
        specific_overlap = specific_query_tokens.intersection(evidence_tokens)
        specific_coverage = len(specific_overlap) / max(len(specific_query_tokens), 1)
        topic_tokens = self._topic_tokens(query_tokens)
        topic_supported = not topic_tokens or bool(topic_tokens.intersection(evidence_tokens))
        return (
            (
                lexical_score >= self.minimum_lexical_score
                or keyword_score >= self.minimum_keyword_score
            )
            and coverage >= 0.4
            and specific_coverage >= 0.5
            and topic_supported
        )

    def generate(self, query: str, results: Sequence[SearchResult]) -> GroundedAnswer:
        query_tokens = set(tokenize(query))
        evidence_result = self._best_evidence_result(query_tokens, results) if results else None
        if evidence_result is None or not self._has_enough_evidence(query_tokens, evidence_result):
            return GroundedAnswer(
                state="insufficient_evidence",
                answer=(
                    "I could not find enough accessible evidence in the knowledge base "
                    "to answer that question."
                ),
                citations=[],
            )

        candidates: List[Tuple[int, int, str, str]] = []
        for result in results[:3]:
            for sentence in self._sentences(result.chunk.text):
                if contains_prompt_injection(sentence):
                    continue
                overlap = len(query_tokens.intersection(tokenize(sentence)))
                if overlap:
                    candidates.append((overlap, -result.rank, sentence, result.chunk.chunk_id))

        candidates.sort(reverse=True)
        selected_sentences = []
        selected_chunk_ids = []
        for _, _, sentence, chunk_id in candidates:
            if sentence in selected_sentences:
                continue
            selected_sentences.append(sentence)
            if chunk_id not in selected_chunk_ids:
                selected_chunk_ids.append(chunk_id)
            if len(selected_sentences) == 1:
                break

        if not selected_sentences:
            return GroundedAnswer(
                state="insufficient_evidence",
                answer=(
                    "I found related documents but not a passage that directly answers "
                    "the question."
                ),
                citations=[],
            )

        return GroundedAnswer(
            state="answered",
            answer=" ".join(selected_sentences),
            citations=[Citation(chunk_id=chunk_id) for chunk_id in selected_chunk_ids],
        )


def build_answer_generator(
    provider_name: str,
    minimum_lexical_score: float,
    minimum_keyword_score: float,
    *,
    settings: Optional[Settings] = None,
) -> AnswerGenerator:
    if provider_name == "extractive":
        return ExtractiveAnswerGenerator(
            minimum_lexical_score=minimum_lexical_score,
            minimum_keyword_score=minimum_keyword_score,
        )
    if provider_name == "openai":
        from atlas.config import get_settings
        from atlas.generation.openai import OpenAIAnswerGenerator

        return OpenAIAnswerGenerator(settings or get_settings())
    if provider_name == "gemini":
        from atlas.config import get_settings
        from atlas.generation.gemini import GeminiAnswerGenerator

        return GeminiAnswerGenerator(settings or get_settings())
    raise ValueError(
        f"Unsupported generation provider '{provider_name}'. "
        "Choose extractive, openai, or gemini."
    )
