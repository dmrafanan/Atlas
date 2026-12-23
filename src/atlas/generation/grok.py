"""Server-only xAI Responses client shared by synthesis and both planners."""

from __future__ import annotations

import json
import re
from typing import Sequence

from atlas.generation.grounded import (
    INSTRUCTIONS,
    GenerationError,
    GenerationTimeoutError,
    GenerationUnavailableError,
    GroundedLLMGenerator,
    LLMAnswer,
    insufficient_evidence,
)
from atlas.generation.usage import record_grok_usage
from atlas.models import GroundedAnswer, SearchResult


def structured_response(settings, *, instructions, data, schema, purpose, limit, timeout):
    key = settings.xai_api_key.get_secret_value().strip()
    model = settings.generation_model.strip()
    if settings.generation_provider != "grok" or not key:
        raise GenerationUnavailableError(
            "Set ATLAS_GENERATION_PROVIDER=grok and XAI_API_KEY on the server or use offline mode."
        )
    if not re.fullmatch(r"grok-[A-Za-z0-9._-]+", model):
        raise GenerationUnavailableError("Set ATLAS_GENERATION_MODEL to a valid Grok model.")
    try:
        import httpx
    except ImportError as exc:
        raise GenerationUnavailableError(
            'Grok dependencies are missing. Install the "llm" extra.'
        ) from exc

    payload = {
        "model": model,
        "store": False,
        "max_output_tokens": limit,
        "input": [
            {"role": "system", "content": instructions},
            {"role": "user", "content": data},
        ],
        "text": {
            "format": {"type": "json_schema", "name": purpose, "strict": True, "schema": schema}
        },
    }
    if model == "grok-4.3":
        payload["reasoning"] = {"effort": "none"}
    try:
        with httpx.Client(timeout=timeout, follow_redirects=False) as client:
            response = client.post(
                "https://api.x.ai/v1/responses",
                headers={"Authorization": f"Bearer {key}"},
                json=payload,
            )
    except httpx.TimeoutException as exc:
        raise GenerationTimeoutError("Grok timed out. Please try again.") from exc
    except httpx.RequestError as exc:
        raise GenerationUnavailableError("Grok could not be reached.") from exc
    if response.status_code == 429:
        raise GenerationUnavailableError("Grok rate limit or quota exhausted.")
    if response.status_code in {401, 402, 403, 404}:
        raise GenerationUnavailableError("Check XAI_API_KEY, model access and account credits.")
    if response.status_code >= 500:
        raise GenerationUnavailableError("Grok is temporarily unavailable.")
    if response.status_code != 200:
        raise GenerationError("Grok rejected the request. Check model configuration.")
    try:
        body = response.json()
        usage = body.get("usage") or {}
        record_grok_usage(usage, purpose)
        if body.get("status") != "completed":
            raise ValueError("incomplete")
        parts = [
            p
            for item in body["output"]
            if item["type"] == "message" and item.get("role") == "assistant"
            for p in item["content"]
        ]
        if len(parts) != 1 or parts[0]["type"] != "output_text" or not parts[0]["text"]:
            raise ValueError("missing output")
        return parts[0]["text"], usage
    except (AttributeError, KeyError, TypeError, ValueError) as exc:
        raise GenerationError("Grok did not return a complete answer.") from exc


class GrokAnswerGenerator(GroundedLLMGenerator):
    provider_name = "grok"
    instructions = INSTRUCTIONS
    purpose = "document_answer"

    def generate(self, query: str, results: Sequence[SearchResult]) -> GroundedAnswer:
        evidence = self._evidence(results)
        if not evidence:
            return insufficient_evidence()
        text, _ = structured_response(
            self.settings,
            instructions=self.instructions,
            data=json.dumps({"question": query, "evidence": evidence}),
            schema=LLMAnswer.model_json_schema(),
            purpose=self.purpose,
            limit=self.settings.generation_max_output_tokens,
            timeout=self.settings.generation_timeout_seconds,
        )
        try:
            generated = LLMAnswer.model_validate_json(text)
        except ValueError as exc:
            raise GenerationError("Grok returned an invalid answer.") from exc
        return self._ground_answer(generated, evidence)
