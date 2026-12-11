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


def record_gemini_usage(body: dict, purpose: str):
    calls = _collector.get()
    if calls is None:
        return
    usage = body.get("usageMetadata", {})
    calls.append(
        {
            "purpose": purpose,
            "reported": bool(usage),
            "input_tokens": usage.get("promptTokenCount", 0),
            "output_tokens": usage.get("candidatesTokenCount", 0),
            "thinking_tokens": usage.get("thoughtsTokenCount", 0),
            "total_tokens": usage.get("totalTokenCount", 0),
            "cached_input_tokens": usage.get("cachedContentTokenCount", 0),
        }
    )


def record_openai_usage(usage, purpose: str):
    calls = _collector.get()
    if calls is None:
        return
    values = usage.model_dump() if hasattr(usage, "model_dump") else usage or {}
    calls.append(
        {
            "purpose": purpose,
            "reported": bool(values),
            "input_tokens": values.get("input_tokens", 0),
            "output_tokens": values.get("output_tokens", 0),
            "total_tokens": values.get("total_tokens", 0),
            "cached_input_tokens": (values.get("input_tokens_details") or {}).get(
                "cached_tokens", 0
            ),
        }
    )
