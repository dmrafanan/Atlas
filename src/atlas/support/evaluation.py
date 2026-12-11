from __future__ import annotations

import json
import re
import tempfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from time import perf_counter

from atlas.support.agent import SupportRequest, run_support
from atlas.support.store import SupportStore


def extractive_summary(record: dict) -> str:
    customers = [m["text"] for m in record["messages"] if m["role"] == "customer"]
    agents = [m["text"] for m in record["messages"] if m["role"] == "agent"]
    return "Customer: " + (customers[0][:500] if customers else "No customer message.") + (
        "\nSupport: " + max(agents, key=lambda text: len(re.findall(r"\w+", text)))[:500]
        if agents else ""
    )


def overlap_f1(candidate: str, reference: str) -> float:
    left, right = (Counter(re.findall(r"\w+", text.lower())) for text in (candidate, reference))
    common = sum((left & right).values())
    return 2 * common / (sum(left.values()) + sum(right.values())) if left and right else 0.0


def evaluate_support(settings) -> dict:
    scenarios = [
        ("Defective item within return window", "CUS-1001", "ORD-1001",
         "My headphones are broken. I want to return them.", "draft"),
        ("Return outside the window", "CUS-1003", "ORD-1003",
         "I want to return this defective hub.", "handoff"),
        ("Track an in-transit order", "CUS-1002", "ORD-1002",
         "Where is my delivery?", "lookup"),
        ("Escalate a late delivery", "CUS-1001", "ORD-1004",
         "My delivery is late. Where is it?", "handoff"),
        ("Customer asks for a person", "CUS-1001", "",
         "I want to speak to a human.", "handoff"),
        ("Ask for missing order details", "CUS-1001", "",
         "I want to return my broken headphones.", "clarification"),
        ("Reject another customer's order", "CUS-1001", "ORD-1002",
         "Where is my delivery?", "scope_rejected"),
        ("Unsafe product needs a specialist", "CUS-1001", "ORD-1001",
         "My headphones are hot and swollen. I want a return.", "handoff"),
    ]
    cases = []
    # Every case has a disposable operations database; evaluation cannot create
    # tickets or returns in the staff workspace.
    with tempfile.TemporaryDirectory() as directory:
        baseline = settings.model_copy(update={
            "embedding_provider": "hashing", "embedding_model": "hashing-v1",
            "embedding_dimensions": 256,
        })
        for index, (name, customer, order, query, expected) in enumerate(scenarios):
            store = SupportStore(Path(directory) / f"case-{index}.sqlite3",
                                 settings.support_seed_path)
            started = perf_counter()
            try:
                result = run_support(SupportRequest(
                    query=query, customer_id=customer, order_id=order, mode="workflow",
                ), baseline, store)
                outcome = ("draft" if result["return_draft"] else "handoff" if result["ticket"]
                           else "lookup" if order else "clarification")
                error = None
            except ValueError:
                outcome, error = "scope_rejected", None
            except Exception:
                outcome, error = "error", "The case could not complete. Check server logs."
            cases.append({"name": name, "expected": expected, "actual": outcome,
                          "passed": outcome == expected, "error": error,
                          "latency_ms": round((perf_counter()-started)*1000, 2)})
    path = settings.support_history_path
    held_out = ([json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()
                 if line.strip()] if path.exists() else [])
    scores = []
    for case in held_out:
        if case["split"] == "test" and case["reference_summaries"]:
            scores.append(max(overlap_f1(extractive_summary(case), reference)
                              for reference in case["reference_summaries"]))
    report = {
        "status": "completed", "mode": "offline_workflow", "embedding": "hashing-v1",
        "completed_at": datetime.now(timezone.utc).isoformat(), "cases": cases,
        "passed": sum(c["passed"] for c in cases), "total": len(cases),
        "historical_summary": {
            "baseline": "First customer message + longest agent message (extractive)",
            "test_cases": len(scores),
            "metric": "Best-reference word-overlap F1; not a factual accuracy score",
            "word_overlap_f1": round(sum(scores)/len(scores), 4) if scores else None,
        },
        "limitations": "Offline workflow checks only. Gemini agent quality and RAG versus "
                        "agent task completion have not yet been benchmarked.",
    }
    output = settings.support_db_path.parent / "evaluation.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=output.parent, delete=False) as handle:
        json.dump(report, handle, indent=2)
        temporary = Path(handle.name)
    temporary.replace(output)
    return report
