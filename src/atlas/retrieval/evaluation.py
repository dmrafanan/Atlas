from __future__ import annotations

import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Iterable, List, Sequence, Tuple

from atlas.models import EvaluationCase
from atlas.retrieval.lexical import LexicalRetriever


def load_evaluation_cases(path: Path) -> List[EvaluationCase]:
    cases = []
    with path.open(encoding="utf-8") as stream:
        for line_number, line in enumerate(stream, start=1):
            if not line.strip():
                continue
            try:
                cases.append(EvaluationCase.model_validate_json(line))
            except ValueError as exc:
                raise ValueError(f"Invalid evaluation case at {path}:{line_number}") from exc
    return cases


def relevant_pairs(case: EvaluationCase) -> List[Tuple[str, int]]:
    return [
        (document_id, page)
        for document_id in case.relevant_documents
        for page in case.relevant_pages
    ]


def recall_at_k(
    retrieved: Sequence[Tuple[str, int]], relevant: Iterable[Tuple[str, int]], k: int
) -> float:
    relevant_set = set(relevant)
    if not relevant_set:
        return 0.0
    retrieved_set = set(retrieved[:k])
    return len(retrieved_set.intersection(relevant_set)) / len(relevant_set)


def reciprocal_rank(
    retrieved: Sequence[Tuple[str, int]], relevant: Iterable[Tuple[str, int]]
) -> float:
    relevant_set = set(relevant)
    for rank, item in enumerate(retrieved, start=1):
        if item in relevant_set:
            return 1.0 / rank
    return 0.0


def evaluate_retriever(
    retriever: LexicalRetriever,
    cases: Sequence[EvaluationCase],
    pipeline_name: str,
) -> Dict[str, object]:
    scored_cases = [case for case in cases if relevant_pairs(case)]
    details = []
    category_recall = defaultdict(list)
    leakage_count = 0

    for case in cases:
        results = retriever.search(case.question, case.user_groups, top_k=10)
        retrieved = [(result.chunk.document_id, result.chunk.page_number) for result in results]
        expected = relevant_pairs(case)
        metrics = {
            "recall_at_1": recall_at_k(retrieved, expected, 1),
            "recall_at_3": recall_at_k(retrieved, expected, 3),
            "recall_at_5": recall_at_k(retrieved, expected, 5),
            "mrr": reciprocal_rank(retrieved, expected),
        }
        if expected:
            category_recall[case.category].append(metrics["recall_at_5"])

        for result in results:
            if not set(case.user_groups).intersection(result.chunk.allowed_groups):
                leakage_count += 1

        details.append(
            {
                "id": case.id,
                "category": case.category,
                "question": case.question,
                "should_refuse": case.should_refuse,
                "metrics": metrics,
                "retrieved": [
                    {
                        "document_id": result.chunk.document_id,
                        "page": result.chunk.page_number,
                        "rank": result.rank,
                        "score": result.score,
                    }
                    for result in results
                ],
            }
        )

    def average(metric: str) -> float:
        if not scored_cases:
            return 0.0
        values = [
            detail["metrics"][metric]
            for detail in details
            if relevant_pairs(next(case for case in cases if case.id == detail["id"]))
        ]
        return round(sum(values) / len(values), 4)

    return {
        "pipeline": pipeline_name,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "case_count": len(cases),
        "scored_retrieval_case_count": len(scored_cases),
        "metrics": {
            "recall_at_1": average("recall_at_1"),
            "recall_at_3": average("recall_at_3"),
            "recall_at_5": average("recall_at_5"),
            "mrr": average("mrr"),
            "acl_leakage_count": leakage_count,
        },
        "category_recall_at_5": {
            category: round(sum(values) / len(values), 4)
            for category, values in sorted(category_recall.items())
        },
        "cases": details,
    }


def write_evaluation_result(result: Dict[str, object], output_path: Path) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
