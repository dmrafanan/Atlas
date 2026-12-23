"""Request-scoped token accounting. Never retain prompts, keys, or response text."""

from contextlib import contextmanager
from contextvars import ContextVar

_collector = ContextVar("atlas_usage", default=None)


@contextmanager
def collect_usage():
    calls = []
    token = _collector.set(calls)
    try:
        yield calls
    finally:
        _collector.reset(token)


def record_grok_usage(usage, purpose: str):
    calls = _collector.get()
    if calls is None:
        return
    reasoning = (usage.get("output_tokens_details") or {}).get("reasoning_tokens", 0)
    # Keep visible and reasoning tokens disjoint for Atlas cost accounting.
    output = usage.get("output_tokens", 0)
    if usage.get("total_tokens") == usage.get("input_tokens", 0) + output:
        output = max(0, output - reasoning)
    calls.append(
        {
            "purpose": purpose,
            "reported": all(k in usage for k in ("input_tokens", "output_tokens")),
            "input_tokens": usage.get("input_tokens", 0),
            "output_tokens": output,
            "thinking_tokens": reasoning,
            "total_tokens": usage.get("total_tokens", 0),
            "cached_input_tokens": (usage.get("input_tokens_details") or {}).get(
                "cached_tokens", 0
            ),
        }
    )
