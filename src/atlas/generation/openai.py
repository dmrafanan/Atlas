from __future__ import annotations

import json
from typing import Sequence

from pydantic import ValidationError

from atlas.generation.grounded import (
    INSTRUCTIONS,
    GroundedLLMGenerator,
    LLMAnswer,
    insufficient_evidence,
)

# Preserve imports used by existing API clients and tests.
from atlas.generation.grounded import GenerationError as GenerationError
from atlas.generation.grounded import GenerationTimeoutError as GenerationTimeoutError
from atlas.generation.grounded import GenerationUnavailableError as GenerationUnavailableError
from atlas.models import GroundedAnswer, SearchResult


class OpenAIAnswerGenerator(GroundedLLMGenerator):
    """Synthesize evidence through OpenAI and validate it against the sent context."""

    provider_name = "openai"

    def generate(self, query: str, results: Sequence[SearchResult]) -> GroundedAnswer:
        evidence = self._evidence(results)
        # No API call (or credential requirement) when there is nothing safe to cite.
        if not evidence:
            return insufficient_evidence()
        api_key = self.settings.openai_api_key.get_secret_value().strip()
        if not api_key:
            raise GenerationUnavailableError(
                "LLM answers are not configured. Set OPENAI_API_KEY on the API server "
                "or select ATLAS_GENERATION_PROVIDER=extractive."
            )
        if not self.settings.generation_model.strip():
            raise GenerationUnavailableError("Set ATLAS_GENERATION_MODEL on the API server.")

        try:
            import openai
        except ImportError as exc:
            raise GenerationUnavailableError(
                'LLM dependencies are missing. Install the project with the "llm" extra.'
            ) from exc

        try:
            # Disable automatic retries so one request has a bounded wait. Keeping
            # the client local also closes its connections when generation fails.
            with openai.OpenAI(
                api_key=api_key,
                timeout=self.settings.generation_timeout_seconds,
                max_retries=0,
            ) as client:
                response = client.responses.create(
                    model=self.settings.generation_model,
                    instructions=INSTRUCTIONS,
                    input=json.dumps({"question": query, "evidence": evidence}),
                    text={
                        "format": {
                            "type": "json_schema",
                            "name": "grounded_answer",
                            "strict": True,
                            "schema": LLMAnswer.model_json_schema(),
                        }
                    },
                    max_output_tokens=self.settings.generation_max_output_tokens,
                    store=False,
                )
        except openai.APITimeoutError as exc:
            raise GenerationTimeoutError("Answer generation timed out. Please try again.") from exc
        except (openai.AuthenticationError, openai.PermissionDeniedError) as exc:
            raise GenerationUnavailableError(
                "The LLM rejected the server credential or model access. "
                "Check the API configuration."
            ) from exc
        except openai.RateLimitError as exc:
            raise GenerationUnavailableError(
                "The LLM is busy or its quota is exhausted. Please try again later."
            ) from exc
        except openai.APIConnectionError as exc:
            raise GenerationUnavailableError(
                "The LLM could not be reached. Please try again later."
            ) from exc
        except openai.OpenAIError as exc:
            raise GenerationError(
                "The LLM request failed. Check the server's model configuration and try again."
            ) from exc

        from atlas.generation.usage import record_openai_usage

        record_openai_usage(response.usage, "document_answer")
        if response.status != "completed" or not response.output_text:
            raise GenerationError("The LLM did not return a complete answer. Please try again.")
        try:
            generated = LLMAnswer.model_validate_json(response.output_text)
        except ValidationError as exc:
            raise GenerationError("The LLM returned an invalid answer. Please try again.") from exc
        return self._ground_answer(generated, evidence)
