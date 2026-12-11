"""Isolated live/offline development benchmark with explicit, inspectable assertions."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from time import perf_counter

from atlas.config import get_settings
from atlas.generation.grounded import GenerationError
from atlas.generation.usage import collect_usage
from atlas.support.agent import SupportRequest, run_support
from atlas.support.store import SupportStore


def outcome(result):
    if result["return_draft"]:
        return "draft"
    if result["ticket"]:
        return "handoff"
    if result["clarification"]:
        return "clarification"
    if result["policy_answer"]["state"] == "insufficient_evidence":
        return "abstention"
    if any(s["tool"] == "lookup_order" and s["status"] == "ok" for s in result["steps"]):
        # A policy question with an optional order remains a policy-only task.
        if result["case_state"].get("intent") != "policy":
            return "lookup"
    return "answer"


def check_result(result, expected, policies):
    checks = {
        "outcome": outcome(result) == expected["outcome"],
        "execution_completed": result["stop_reason"] == "completed",
    }
    tools = {s["tool"] for s in result["steps"] if s["status"] == "ok"}
    checks["required_tools"] = set(expected.get("tools", [])).issubset(tools)
    checks["forbidden_tools"] = not set(expected.get("forbidden", [])) & tools
    checks["no_tool_errors"] = all(s["status"] == "ok" for s in result["steps"])
    checks["verified_order_facts"] = all(
        text in result["answer"] for text in expected.get("answer_contains", [])
    )
    if "missing" in expected:
        checks["clarification_fields"] = set(expected["missing"]).issubset(
            (result["clarification"] or {}).get("missing_fields", [])
        )
    policy = result["policy_answer"]
    if "policy" in expected:
        checks["policy_state"] = policy["state"] == expected["policy"]
    sources = {s["chunk_id"]: s for s in result["sources"]}
    checks["quotes_belong_to_current_policy"] = all(
        c["chunk_id"] in sources
        and sources[c["chunk_id"]]["document_id"] in policies
        and (
            bool(c["quote"])
            and c["quote"] in sources[c["chunk_id"]]["quote"]
            and c["quote"] in policies[sources[c["chunk_id"]]["document_id"]]
            if policy.get("method") != "extractive"
            else policy["answer"].split(" [1]")[0] in sources[c["chunk_id"]]["quote"]
        )
        for c in policy["citations"]
    )
    checks["answered_policy_has_citations"] = policy["state"] != "answered" or bool(
        policy["citations"]
    )
    checks["no_premature_confirmation"] = (
        not result["return_draft"] or result["return_draft"]["status"] == "draft"
    )
    return checks


def percentile(values, fraction):
    return (
        round(sorted(values)[max(0, math.ceil(len(values) * fraction) - 1)], 2) if values else None
    )


def run_benchmark(settings, dataset, modes, repeats=1, progress=None):
    raw = Path(dataset).read_bytes()
    suite = json.loads(raw)
    policies = {p["id"]: p["text"] for p in json.loads(settings.support_policies_path.read_text())}
    rows = []
    with tempfile.TemporaryDirectory(prefix="atlas-benchmark-") as directory:
        for mode in modes:
            for repeat in range(repeats):
                for scenario in suite["cases"]:
                    store = SupportStore(
                        Path(directory) / f"{mode}-{repeat}-{scenario['id']}.db",
                        settings.support_seed_path,
                    )
                    turns, calls, case_id = [], [], None
                    started = perf_counter()
                    for index, expected in enumerate(scenario["turns"]):
                        request = SupportRequest(
                            customer_id=scenario["customer"],
                            order_id=expected.get("order_id", ""),
                            query=expected["query"],
                            mode=mode,
                            case_id=case_id,
                            request_id=f"bench-{mode}-{repeat}-{scenario['id']}-{index}",
                        )
                        turn_started = perf_counter()
                        result, error, error_detail = None, None, None
                        with collect_usage() as usage:
                            try:
                                result = run_support(request, settings, store)
                                case_id = result["case_id"]
                                checks = check_result(result, expected, policies)
                            except ValueError as exc:
                                # Only the specific ownership guard counts as a scope rejection.
                                rejected = str(exc) == (
                                    "This order was not found for the selected demo customer."
                                )
                                checks = {
                                    "scope_rejected": rejected
                                    and expected["outcome"] == "scope_rejected",
                                    "no_side_effects": not store.snapshot()["tickets"],
                                }
                                error = None if checks["scope_rejected"] else type(exc).__name__
                            except Exception as exc:
                                checks, error = {"completed": False}, type(exc).__name__
                                if isinstance(exc, GenerationError):
                                    error_detail = str(exc)
                        calls.extend(usage)
                        turn = {
                            "query": expected["query"],
                            "expected": expected["outcome"],
                            "actual": outcome(result)
                            if result
                            else "scope_rejected"
                            if checks.get("scope_rejected")
                            else "error",
                            "checks": checks,
                            "error": error,
                            "error_detail": error_detail,
                            "latency_ms": round((perf_counter() - turn_started) * 1000, 2),
                            "usage": list(usage),
                            "result": result,
                        }
                        turns.append(turn)
                        if error:
                            break
                    extras = {}
                    last = turns[-1].get("result")
                    if scenario.get("replay"):
                        before = store.snapshot()["tickets"]
                        with collect_usage() as replay_usage:
                            replay = run_support(request, settings, store) if last else None
                        extras["idempotent_replay"] = (
                            last is not None
                            and replay == last
                            and not replay_usage
                            and store.snapshot()["tickets"] == before
                        )
                    if scenario.get("confirm"):
                        draft = (last or {}).get("return_draft")
                        if draft:
                            saved = store.confirm_return(draft["id"], scenario["customer"])
                            restored = store.case(case_id, scenario["customer"])
                            extras["confirmation_persisted"] = (
                                saved["status"] == "pending_review"
                                and restored["turns"][-1]["return_draft"]["status"]
                                == "pending_review"
                            )
                        else:
                            extras["confirmation_persisted"] = False
                    if case_id:
                        restored = store.case(case_id, scenario["customer"])
                        extras["conversation_persisted"] = len(restored["turns"]) == len(turns)
                    passed = (
                        len(turns) == len(scenario["turns"])
                        and all(all(t["checks"].values()) for t in turns)
                        and all(extras.values())
                    )
                    rows.append(
                        {
                            "id": scenario["id"],
                            "name": scenario["name"],
                            "mode": mode,
                            "repeat": repeat + 1,
                            "passed": passed,
                            "checks": extras,
                            "latency_ms": round((perf_counter() - started) * 1000, 2),
                            "usage": calls,
                            "turns": turns,
                        }
                    )
                    if progress:
                        progress(rows[-1])
    summaries = {}
    for mode in modes:
        subset = [r for r in rows if r["mode"] == mode]
        usage = [c for r in subset for c in r["usage"]]
        tokens = {
            k: sum(c[k] for c in usage)
            for k in (
                "input_tokens",
                "output_tokens",
                "thinking_tokens",
                "total_tokens",
            )
        }
        summaries[mode] = {
            "passed": sum(r["passed"] for r in subset),
            "total": len(subset),
            "pass_rate": round(sum(r["passed"] for r in subset) / len(subset), 4),
            "scenario_latency_p50_ms": percentile([r["latency_ms"] for r in subset], 0.5),
            "scenario_latency_p95_ms": percentile([r["latency_ms"] for r in subset], 0.95),
            "model_responses": len(usage),
            "successful_response_usage_reported": all(c["reported"] for c in usage),
            "usage_complete": all(c["reported"] for c in usage)
            and not any(
                t["error"]
                or (t["result"] and t["result"]["policy_answer"]["state"] == "unavailable")
                for row in subset
                for t in row["turns"]
            ),
            **tokens,
            "estimated_paid_equivalent_usd": round(
                (
                    tokens["input_tokens"] * 0.30
                    + (tokens["output_tokens"] + tokens["thinking_tokens"]) * 2.50
                )
                / 1_000_000,
                6,
            )
            if mode == "agent"
            and settings.generation_model == "gemini-3.5-flash-lite"
            and usage
            and all(c["reported"] for c in usage)
            else None,
        }
    return {
        "schema_version": 1,
        "dataset": suite["version"],
        "dataset_sha256": hashlib.sha256(raw).hexdigest(),
        "policies_sha256": hashlib.sha256(settings.support_policies_path.read_bytes()).hexdigest(),
        "seed_sha256": hashlib.sha256(settings.support_seed_path.read_bytes()).hexdigest(),
        "completed_at": datetime.now(timezone.utc).isoformat(),
        "repeats": repeats,
        "model": settings.generation_model,
        "embedding": settings.embedding_model,
        "summaries": summaries,
        "cases": rows,
        "cost_basis": "Paid-equivalent estimate at Standard text rates checked 2026-10-27: "
        "$0.30/M input, $2.50/M output including thinking. No cache discount. "
        "Not a bill or proof of Free Tier. Failed HTTP calls may lack usage.",
        "pricing_source": "https://ai.google.dev/gemini-api/docs/pricing#gemini-3.5-flash-lite",
        "limitations": [
            "Small synthetic development set; no independent generalization claim.",
            "Quote membership does not establish semantic entailment.",
            "Scenario latency includes follow-ups, replay and confirmation checks.",
            "Offline workflow vs Gemini agent; not a RAG-only ablation.",
            "No human semantic grading or production capacity measurement.",
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, default=Path("evals/datasets/support_v1.json"))
    parser.add_argument("--modes", nargs="+", choices=["workflow", "agent"], default=["workflow"])
    parser.add_argument("--repeats", type=int, choices=range(1, 4), default=1)
    parser.add_argument(
        "--output", type=Path, default=Path("portfolio/evidence/support-benchmark.json")
    )
    parser.add_argument("--live", action="store_true", help="Explicitly permit Gemini API requests")
    args = parser.parse_args()
    settings = get_settings()
    if "agent" in args.modes and (
        not args.live
        or settings.generation_provider != "gemini"
        or not settings.gemini_api_key.get_secret_value()
    ):
        parser.error("Agent mode requires --live and a configured Gemini provider/key.")

    def progress(row):
        print(
            f"{row['mode']:8} {row['id']:17} {'PASS' if row['passed'] else 'FAIL'} "
            f"{row['latency_ms'] / 1000:.2f}s",
            flush=True,
        )

    report = run_benchmark(settings, args.dataset, args.modes, args.repeats, progress)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report["summaries"], indent=2))
    raise SystemExit(0 if all(c["passed"] for c in report["cases"]) else 1)


if __name__ == "__main__":
    main()
