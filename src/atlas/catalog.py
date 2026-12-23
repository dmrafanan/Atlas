from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path
from typing import Iterable, List, Sequence

from atlas.models import (
    Chunk,
    DocumentSummary,
    EvaluationRunSummary,
    EvaluationSummaryResponse,
    LoadSmokeSummary,
)
from atlas.retrieval.evaluation import load_evaluation_cases


def summarize_documents(
    chunks: Sequence[Chunk],
    user_groups: Iterable[str],
    include_superseded: bool = False,
) -> List[DocumentSummary]:
    group_set = set(user_groups)
    grouped = defaultdict(list)
    for chunk in chunks:
        if chunk.status == "superseded" and not include_superseded:
            continue
        if not group_set.intersection(chunk.allowed_groups):
            continue
        grouped[chunk.document_id].append(chunk)

    summaries = []
    for document_chunks in grouped.values():
        first = document_chunks[0]
        summaries.append(
            DocumentSummary(
                document_id=first.document_id,
                title=first.title,
                version=first.version,
                effective_date=first.effective_date,
                status=first.status,
                page_count=len({chunk.page_number for chunk in document_chunks}),
                chunk_count=len(document_chunks),
                allowed_groups=first.allowed_groups,
                source_path=first.source_path,
            )
        )

    return sorted(
        summaries,
        key=lambda document: (
            document.status == "superseded",
            document.title.lower(),
            document.version,
        ),
    )


def load_evaluation_summary(
    dataset_path: Path,
    results_path: Path,
    load_smoke_path: Path | None = None,
) -> EvaluationSummaryResponse:
    cases = load_evaluation_cases(dataset_path)
    runs = []
    # The conversation dashboard shares this directory with retrieval runs.
    # Keep validation strict for every other artifact, including unknown files.
    dashboard_files = {
        "dashboard.json", "judgments.json", "workflow.json", "dialogue.json",
        "grok-support.json", "grok-dialogue.json",
    }
    for result_path in sorted(results_path.glob("*.json")):
        if result_path.name in dashboard_files:
            continue
        payload = json.loads(result_path.read_text(encoding="utf-8"))
        metrics = payload.get("metrics") if isinstance(payload, dict) else None
        if not isinstance(metrics, dict):
            raise ValueError(f"Evaluation result has no metrics object: {result_path}")

        numeric_metrics = {}
        for name, value in metrics.items():
            if not isinstance(value, (int, float)):
                raise ValueError(
                    f"Evaluation metric {name!r} is not numeric: {result_path}"
                )
            numeric_metrics[name] = float(value)

        runs.append(
            EvaluationRunSummary(
                name=result_path.stem,
                kind="answer" if "answer" in result_path.stem else "retrieval",
                pipeline=str(payload["pipeline"]),
                created_at=payload["created_at"],
                case_count=int(payload["case_count"]),
                scored_retrieval_case_count=payload.get("scored_retrieval_case_count"),
                metrics=numeric_metrics,
            )
        )

    runs.sort(key=lambda run: run.created_at, reverse=True)
    load_smoke = None
    if load_smoke_path and load_smoke_path.exists():
        payload = json.loads(load_smoke_path.read_text(encoding="utf-8"))
        latency = payload["latency_ms"]
        load_smoke = LoadSmokeSummary(
            created_at=payload["created_at"],
            target=payload["target"],
            requests=payload["requests"],
            concurrency=payload["concurrency"],
            success_count=payload["success_count"],
            failure_count=payload["failure_count"],
            success_rate=payload["success_rate"],
            throughput_requests_per_second=payload["throughput_requests_per_second"],
            latency_p50_ms=latency["p50"],
            latency_p95_ms=latency["p95"],
            latency_max_ms=latency["max"],
        )

    return EvaluationSummaryResponse(
        dataset=str(dataset_path),
        dataset_case_count=len(cases),
        runs=runs,
        load_smoke=load_smoke,
    )
