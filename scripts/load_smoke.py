#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import math
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import List
from urllib.request import Request, urlopen

QUESTIONS = [
    ("How many paid sick-leave days do full-time employees receive?", False),
    ("Who approves a purchase over USD 10000?", False),
    ("How quickly must compromised production credentials be rotated?", False),
    ("Does Northstar provide pet insurance?", True),
]


@dataclass
class RequestResult:
    latency_ms: float
    valid: bool
    error: str = ""


def send_request(url: str, request_number: int, timeout: float) -> RequestResult:
    question, should_refuse = QUESTIONS[request_number % len(QUESTIONS)]
    body = json.dumps(
        {
            "query": question,
            "user_groups": ["employees"],
            "top_k": 5,
        }
    ).encode("utf-8")
    request = Request(
        url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    started = time.perf_counter()
    try:
        with urlopen(request, timeout=timeout) as response:
            payload = json.loads(response.read().decode("utf-8"))
        latency_ms = (time.perf_counter() - started) * 1000
        refused = payload["state"] == "insufficient_evidence"
        citations_valid = payload["citation_validation"]["valid"]
        sources_valid = not should_refuse or payload["sources"] == []
        valid = refused == should_refuse and citations_valid and sources_valid
        return RequestResult(
            latency_ms=latency_ms,
            valid=valid,
            error="" if valid else "response contract mismatch",
        )
    except Exception as exc:  # noqa: BLE001 - load runner records transport failures
        return RequestResult(
            latency_ms=(time.perf_counter() - started) * 1000,
            valid=False,
            error=str(exc),
        )


def percentile(values: List[float], percentile_value: float) -> float:
    ordered = sorted(values)
    index = max(0, math.ceil(len(ordered) * percentile_value) - 1)
    return ordered[index]


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Concurrent Atlas answer-API smoke load with contract checks."
    )
    parser.add_argument(
        "--url",
        default="http://127.0.0.1:8765/v1/answer",
        help="Atlas answer endpoint.",
    )
    parser.add_argument("--requests", type=int, default=50)
    parser.add_argument("--concurrency", type=int, default=10)
    parser.add_argument("--timeout", type=float, default=5.0)
    parser.add_argument("--max-p95-ms", type=float, default=2000.0)
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("load/results/local_smoke.json"),
    )
    args = parser.parse_args()

    if args.requests < 1 or args.concurrency < 1:
        parser.error("--requests and --concurrency must be positive")

    started = time.perf_counter()
    with ThreadPoolExecutor(max_workers=args.concurrency) as executor:
        futures = [
            executor.submit(send_request, args.url, number, args.timeout)
            for number in range(args.requests)
        ]
        results = [future.result() for future in as_completed(futures)]

    elapsed = time.perf_counter() - started
    latencies = [result.latency_ms for result in results]
    failures = [result for result in results if not result.valid]
    summary = {
        "created_at": datetime.now(timezone.utc).isoformat(),
        "target": "local_atlas_answer_api",
        "requests": len(results),
        "concurrency": args.concurrency,
        "success_count": len(results) - len(failures),
        "failure_count": len(failures),
        "success_rate": round((len(results) - len(failures)) / len(results), 4),
        "throughput_requests_per_second": round(len(results) / elapsed, 2),
        "latency_ms": {
            "p50": round(percentile(latencies, 0.50), 2),
            "p95": round(percentile(latencies, 0.95), 2),
            "max": round(max(latencies), 2),
        },
        "failure_samples": [failure.error for failure in failures[:3]],
    }
    print(json.dumps(summary, indent=2))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")

    if failures or summary["latency_ms"]["p95"] > args.max_p95_ms:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
