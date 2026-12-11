from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Sequence, Set, Tuple

from atlas.models import EvaluationCase
from atlas.retrieval.evaluation import relevant_pairs
from atlas.retrieval.lexical import tokenize
from atlas.service import RAGService


def token_f1(candidate: str, reference: str) -> float:
    candidate_tokens = tokenize(candidate)
    reference_tokens = tokenize(reference)
    if not candidate_tokens or not reference_tokens:
        return 0.0

    candidate_counts = {}
    for token in candidate_tokens:
        candidate_counts[token] = candidate_counts.get(token, 0) + 1
    reference_counts = {}
    for token in reference_tokens:
        reference_counts[token] = reference_counts.get(token, 0) + 1

    overlap = sum(
        min(count, reference_counts.get(token, 0)) for token, count in candidate_counts.items()
    )
    precision = overlap / len(candidate_tokens)
    recall = overlap / len(reference_tokens)
    if not precision or not recall:
        return 0.0
    return 2 * precision * recall / (precision + recall)


def evaluate_answers(
    service: RAGService,
    cases: Sequence[EvaluationCase],
    pipeline_name: str,
) -> Dict[str, object]:
    details = []
    state_correct = []
    refusal_correct = []
    citation_precisions = []
    citation_recalls = []
    answer_f1_scores = []

    for case in cases:
        response = service.ask(case.question, case.user_groups)
        expected_refusal = case.should_refuse
        actual_refusal = response.state == "insufficient_evidence"
        is_state_correct = expected_refusal == actual_refusal
        state_correct.append(float(is_state_correct))
        if expected_refusal:
            refusal_correct.append(float(actual_refusal))

        gold_sources: Set[Tuple[str, int]] = set(relevant_pairs(case))
        cited_sources = {(source.document_id, source.page_number) for source in response.sources}
        if gold_sources:
            citation_precision = (
                len(cited_sources.intersection(gold_sources)) / len(cited_sources)
                if cited_sources
                else 0.0
            )
            citation_recall = len(cited_sources.intersection(gold_sources)) / len(gold_sources)
            citation_precisions.append(citation_precision)
            citation_recalls.append(citation_recall)
        else:
            citation_precision = None
            citation_recall = None

        answer_f1 = (
            token_f1(response.answer, case.expected_answer) if case.expected_answer else None
        )
        if answer_f1 is not None:
            answer_f1_scores.append(answer_f1)

        details.append(
            {
                "id": case.id,
                "category": case.category,
                "state": response.state,
                "expected_refusal": expected_refusal,
                "state_correct": is_state_correct,
                "answer": response.answer,
                "answer_token_f1": answer_f1,
                "citation_precision": citation_precision,
                "citation_recall": citation_recall,
                "cited_sources": [
                    {
                        "document_id": source.document_id,
                        "page": source.page_number,
                        "chunk_id": source.chunk_id,
                    }
                    for source in response.sources
                ],
            }
        )

    def average(values) -> float:
        return round(sum(values) / len(values), 4) if values else 0.0

    return {
        "pipeline": pipeline_name,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "case_count": len(cases),
        "metrics": {
            "answer_state_accuracy": average(state_correct),
            "refusal_recall": average(refusal_correct),
            "citation_precision": average(citation_precisions),
            "citation_recall": average(citation_recalls),
            "answer_token_f1": average(answer_f1_scores),
        },
        "cases": details,
    }


def write_answer_evaluation(result: Dict[str, object], output_path: Path) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
