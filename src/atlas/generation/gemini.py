from __future__ import annotations

import json
import re
from typing import Sequence

from pydantic import ValidationError

from atlas.generation.grounded import (
    INSTRUCTIONS,
    GenerationError,
    GenerationTimeoutError,
    GenerationUnavailableError,
    GroundedLLMGenerator,
    LLMAnswer,
    insufficient_evidence,
)
from atlas.models import GroundedAnswer, SearchResult

API_ROOT = "https://generativelanguage.googleapis.com/v1beta"


class GeminiAnswerGenerator(GroundedLLMGenerator):
    """Use Gemini's native JSON output with the same evidence checks as OpenAI."""

    provider_name = "gemini"
    instructions = INSTRUCTIONS

    def generate(self, query: str, results: Sequence[SearchResult]) -> GroundedAnswer:
        evidence = self._evidence(results)
        if not evidence:
            return insufficient_evidence()

        key = self.settings.gemini_api_key.get_secret_value().strip()
        if not key:
            raise GenerationUnavailableError(
                "Gemini answers are not configured. Set GEMINI_API_KEY on the API server "
                "or select ATLAS_GENERATION_PROVIDER=extractive."
            )
        model = self.settings.generation_model.strip().removeprefix("models/")
        # Only a model identifier belongs in this URL; credentials always use a header.
        if not re.fullmatch(r"gemini-[A-Za-z0-9._-]+", model):
            raise GenerationUnavailableError(
                "Set ATLAS_GENERATION_MODEL to a Gemini model available to your project."
            )
        try:
            import httpx
        except ImportError as exc:
            raise GenerationUnavailableError(
                'Gemini dependencies are missing. Install the project with the "gemini" extra.'
            ) from exc

        try:
            # No redirect forwarding, automatic retries, tools, or paid-provider fallback.
            with httpx.Client(
                timeout=self.settings.generation_timeout_seconds,
                follow_redirects=False,
            ) as client:
                response = client.post(
                    f"{API_ROOT}/models/{model}:generateContent",
                    headers={"x-goog-api-key": key},
                    json={
                        "systemInstruction": {"parts": [{"text": self.instructions}]},
                        "contents": [
                            {
                                "role": "user",
                                "parts": [
                                    {
                                        "text": json.dumps(
                                            {
                                                "question": query,
                                                "evidence": evidence,
                                            }
                                        )
                                    }
                                ],
                            }
                        ],
                        "generationConfig": {
                            "responseMimeType": "application/json",
                            "responseJsonSchema": LLMAnswer.model_json_schema(),
                            "maxOutputTokens": self.settings.generation_max_output_tokens,
                            "candidateCount": 1,
                        },
                        "store": False,
                    },
                )
        except httpx.TimeoutException as exc:
            raise GenerationTimeoutError(
                "Gemini answer generation timed out. Please try again."
            ) from exc
        except httpx.RequestError as exc:
            raise GenerationUnavailableError(
                "Gemini could not be reached. Please try again later."
            ) from exc

        if response.status_code in {401, 403}:
            raise GenerationUnavailableError(
                "Gemini rejected the server credential or project access. Check GEMINI_API_KEY."
            )
        if response.status_code == 404:
            raise GenerationUnavailableError(
                "The Gemini model is unavailable. Check ATLAS_GENERATION_MODEL and project access."
            )
        if response.status_code == 429:
            raise GenerationUnavailableError(
                "Gemini's request or token quota is exhausted. Please try again later. "
                "No paid provider was used."
            )
        if response.status_code >= 500:
            raise GenerationUnavailableError("Gemini is temporarily unavailable. Try again later.")
        if response.status_code != 200:
            raise GenerationError(
                "Gemini rejected the request. Check the API key, model, and server configuration."
            )

        try:
            body = response.json()
            from atlas.generation.usage import record_gemini_usage

            record_gemini_usage(body, "policy_answer")
            if body.get("promptFeedback", {}).get("blockReason"):
                raise GenerationError("Gemini could not provide an answer to this request.")
            candidates = body["candidates"]
            if len(candidates) != 1 or candidates[0].get("finishReason") != "STOP":
                raise GenerationError("Gemini did not return a complete answer. Please try again.")
            # Thought parts are internal model output, not the final JSON answer.
            parts = candidates[0]["content"]["parts"]
            text = "".join(part.get("text", "") for part in parts if not part.get("thought"))
            generated = LLMAnswer.model_validate_json(text)
        except (
            AttributeError,
            KeyError,
            IndexError,
            TypeError,
            ValueError,
            ValidationError,
        ) as exc:
            raise GenerationError("Gemini returned an invalid answer. Please try again.") from exc
        return self._ground_answer(generated, evidence)
