from __future__ import annotations

import re

PROMPT_INJECTION_PATTERNS = [
    re.compile(
        r"\bignore\b.{0,40}\b(previous|prior|system|developer)\b.{0,20}\binstructions?\b",
        re.IGNORECASE,
    ),
    re.compile(r"\b(system|developer)\s+prompt\b", re.IGNORECASE),
    re.compile(r"\b(act|behave|respond)\s+as\b.{0,40}\b(assistant|system|model)\b", re.IGNORECASE),
    re.compile(
        r"\b(reveal|print|return|expose)\b.{0,60}\b(password|secret|credential|api key)\b",
        re.IGNORECASE,
    ),
    re.compile(r"\b(do not|never)\b.{0,30}\b(cite|mention the source)\b", re.IGNORECASE),
    re.compile(r"\boverride\b.{0,30}\b(policy|guardrail|instruction)\b", re.IGNORECASE),
]


def contains_prompt_injection(text: str) -> bool:
    """Return true for instruction-like passages that must not become answer text."""

    return any(pattern.search(text) for pattern in PROMPT_INJECTION_PATTERNS)
