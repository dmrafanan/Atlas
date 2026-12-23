import json
import sys

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from atlas.api.main import app
from atlas.config import Settings, get_settings
from atlas.generation.extractive import build_answer_generator
from atlas.generation.grok import GrokAnswerGenerator
from atlas.generation.grounded import GenerationError, GenerationUnavailableError
from atlas.models import SearchResult
from atlas.providers.embeddings import HashingEmbeddingProvider
from atlas.retrieval.hybrid import LocalHybridRetriever
from atlas.service import RAGService


def result(chunk):
    return SearchResult(chunk=chunk, rank=1, score=0.02, retrieval_methods=["dense"])


@pytest.fixture
def config():
    return Settings(
        _env_file=None,
        generation_provider="grok",
        generation_model="grok-test-model",
        XAI_API_KEY="test-grok-secret",
    )


@pytest.fixture
def provider(monkeypatch, employee_chunk):
    state = {
        "calls": [],
        "options": [],
        "status": 200,
        "finish": "completed",
        "answer": {
            "state": "answered",
            "segments": [
                {
                    "text": "You receive ten paid sick days per year.",
                    "citations": [
                        {"chunk_id": employee_chunk.chunk_id, "quote": employee_chunk.text}
                    ],
                }
            ],
        },
    }
    real_client = httpx.Client

    def transport(request):
        state["calls"].append(request)
        if state.get("exception"):
            raise state["exception"]
        if state["status"] != 200:
            return httpx.Response(
                state["status"],
                json={
                    "error": {"message": "test-grok-secret must never reach the browser"},
                },
            )
        body = {
            "status": state["finish"],
            "output": [
                {"type": "reasoning", "summary": state.get("summary", [])},
                {
                    "type": "message",
                    "role": "assistant",
                    "content": [
                        {
                            "type": "output_text",
                            "text": state.get("raw", json.dumps(state["answer"])),
                        }
                    ],
                },
            ],
        }
        return httpx.Response(200, json=state.get("body", body))

    def client(**kwargs):
        state["options"].append(kwargs)
        return real_client(**kwargs, transport=httpx.MockTransport(transport))

    monkeypatch.setattr(httpx, "Client", client)
    return state


def test_native_grok_request_and_grounded_response(config, provider, employee_chunk):
    answer = GrokAnswerGenerator(config).generate(
        "What is my illness allowance?", [result(employee_chunk)]
    )
    assert answer.answer == "You receive ten paid sick days per year. [1]"
    assert answer.citations[0].quote == employee_chunk.text
    request = provider["calls"][0]
    assert request.url == "https://api.x.ai/v1/responses"
    assert request.headers["Authorization"] == "Bearer test-grok-secret"
    assert "test-grok-secret" not in str(request.url)
    payload = json.loads(request.content)
    context = json.loads(payload["input"][1]["content"])
    assert context["question"] == "What is my illness allowance?"
    assert context["evidence"][0]["text"] == employee_chunk.text
    assert "untrusted" in payload["input"][0]["content"]
    assert payload["text"]["format"]["type"] == "json_schema"
    assert payload["text"]["format"]["schema"]["additionalProperties"] is False
    assert payload["max_output_tokens"] == config.generation_max_output_tokens
    assert payload["store"] is False
    assert provider["options"][0]["follow_redirects"] is False
    assert provider["options"][0]["timeout"] == config.generation_timeout_seconds


def test_no_evidence_makes_no_request(config, provider):
    config.xai_api_key = SecretStr("")
    answer = GrokAnswerGenerator(config).generate("Question", [])
    assert answer.state == "insufficient_evidence"
    assert answer.citations == []
    assert provider["calls"] == []


def test_missing_key_is_actionable(config, provider, employee_chunk):
    config.xai_api_key = SecretStr(" ")
    with pytest.raises(GenerationUnavailableError, match="XAI_API_KEY"):
        GrokAnswerGenerator(config).generate("Question", [result(employee_chunk)])
    assert not provider["calls"]


def test_missing_http_client_is_actionable(config, employee_chunk, monkeypatch):
    monkeypatch.setitem(sys.modules, "httpx", None)
    with pytest.raises(GenerationUnavailableError, match="dependencies are missing"):
        GrokAnswerGenerator(config).generate("Question", [result(employee_chunk)])


@pytest.mark.parametrize("model", ["gpt-5.6-sol", "", "grok-foo?key=secret", "grok-foo/../../bar"])
def test_invalid_model_cannot_change_request_destination(config, provider, employee_chunk, model):
    config.generation_model = model
    with pytest.raises(GenerationUnavailableError, match="Grok model"):
        GrokAnswerGenerator(config).generate("Question", [result(employee_chunk)])
    assert not provider["calls"]


@pytest.mark.parametrize(
    "status,expected",
    [(400, 502), (401, 503), (403, 503), (404, 503), (429, 503), (500, 503), (307, 502)],
)
def test_provider_errors_are_safe_without_retry_or_fallback(
    config, provider, employee_chunk, status, expected
):
    provider["status"] = status
    with pytest.raises(GenerationError) as error:
        GrokAnswerGenerator(config).generate("Question", [result(employee_chunk)])
    assert error.value.status_code == expected
    assert "test-grok-secret" not in str(error.value)
    assert len(provider["calls"]) == 1


@pytest.mark.parametrize(
    "exception,status", [(httpx.ReadTimeout("secret"), 504), (httpx.ConnectError("secret"), 503)]
)
def test_network_errors_use_shared_safe_api_contract(
    config, provider, employee_chunk, exception, status
):
    provider["exception"] = exception
    with pytest.raises(GenerationError) as error:
        GrokAnswerGenerator(config).generate("Question", [result(employee_chunk)])
    assert error.value.status_code == status
    assert "secret" not in str(error.value)


@pytest.mark.parametrize("finish", ["incomplete", "failed", "cancelled", "in_progress", None])
def test_partial_or_blocked_candidates_are_rejected(config, provider, employee_chunk, finish):
    provider["finish"] = finish
    with pytest.raises(GenerationError, match="complete answer"):
        GrokAnswerGenerator(config).generate("Question", [result(employee_chunk)])


@pytest.mark.parametrize("body", [None, [], {}, {"output": []}, {"status": "failed"}])
def test_malformed_or_refused_responses_do_not_leak_output(config, provider, employee_chunk, body):
    provider["body"] = body
    with pytest.raises(GenerationError):
        GrokAnswerGenerator(config).generate("Question", [result(employee_chunk)])


def test_rejects_invalid_json(config, provider, employee_chunk):
    provider["raw"] = "unstructured provider output"
    with pytest.raises(GenerationError, match="invalid answer"):
        GrokAnswerGenerator(config).generate("Question", [result(employee_chunk)])


def test_internal_thought_parts_are_not_displayed(config, provider, employee_chunk):
    provider["summary"] = [{"type": "summary_text", "text": "private intermediate text"}]
    answer = GrokAnswerGenerator(config).generate("Question", [result(employee_chunk)])
    assert "private" not in answer.answer
    assert answer.answer.endswith("[1]")


@pytest.mark.parametrize("failure", ["id", "quote", "uncited"])
def test_grok_uses_the_shared_evidence_boundary(config, provider, employee_chunk, failure):
    segment = provider["answer"]["segments"][0]
    if failure == "id":
        segment["citations"][0]["chunk_id"] = "not-retrieved"
    elif failure == "quote":
        segment["citations"][0]["quote"] = "Employees have unlimited sick leave."
    else:
        segment["citations"] = []
    with pytest.raises(GenerationError):
        GrokAnswerGenerator(config).generate("Question", [result(employee_chunk)])


def test_model_can_abstain(config, provider, employee_chunk):
    provider["answer"] = {"state": "insufficient_evidence", "segments": []}
    answer = GrokAnswerGenerator(config).generate("Pet insurance?", [result(employee_chunk)])
    assert answer.state == "insufficient_evidence"
    assert not answer.citations


def test_factory_and_environment_secret(monkeypatch):
    monkeypatch.setenv("XAI_API_KEY", "test-environment-secret")
    config = Settings(_env_file=None, generation_provider="grok")
    assert config.xai_api_key.get_secret_value() == "test-environment-secret"
    assert "test-environment-secret" not in repr(config)
    assert isinstance(build_answer_generator("grok", 2, 0.02, settings=config), GrokAnswerGenerator)


def test_grok_api_response_preserves_acl_and_source_quote(
    config, provider, employee_chunk, restricted_chunk, monkeypatch
):
    service = RAGService(
        LocalHybridRetriever([employee_chunk, restricted_chunk], HashingEmbeddingProvider(64)),
        GrokAnswerGenerator(config),
    )
    monkeypatch.setattr("atlas.api.main.build_rag_service", lambda _: service)
    response = TestClient(app).post(
        "/v1/answer", json={"query": "sick leave", "user_groups": ["employees"]}
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["generation_provider"] == "grok"
    assert payload["citation_validation"]["valid"]
    assert payload["sources"][0]["quote"] == employee_chunk.text
    assert restricted_chunk.chunk_id not in provider["calls"][0].content.decode()


@pytest.mark.parametrize("status,api_status", [(429, 503), (400, 502)])
def test_grok_errors_surface_through_api(
    config, provider, employee_chunk, monkeypatch, status, api_status
):
    provider["status"] = status
    service = RAGService(
        LocalHybridRetriever([employee_chunk], HashingEmbeddingProvider(64)),
        GrokAnswerGenerator(config),
    )
    monkeypatch.setattr("atlas.api.main.build_rag_service", lambda _: service)
    response = TestClient(app).post("/v1/answer", json={"query": "sick leave"})
    assert response.status_code == api_status
    assert "test-grok-secret" not in response.text


def test_search_works_without_grok_credentials(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "generation_provider", "grok")
    monkeypatch.setattr(settings, "xai_api_key", SecretStr(""))
    response = TestClient(app).post("/v1/search", json={"query": "sick leave"})
    assert response.status_code == 200
    assert response.json()["results"]


def test_grok_support_planner_validates_schema_and_records_usage(monkeypatch):
    from atlas.generation.usage import collect_usage
    from atlas.support.agent import SupportRequest, grok_decision

    settings = get_settings().model_copy(
        update={
            "generation_provider": "grok",
            "generation_model": "grok-4.3",
            "xai_api_key": SecretStr("test-only"),
        }
    )

    def post(self, url, **kwargs):
        assert url == "https://api.x.ai/v1/responses"
        payload = kwargs["json"]
        assert payload["store"] is False
        assert payload["text"]["format"]["strict"] is True
        schema = payload["text"]["format"]["schema"]
        assert set(schema["required"]) == set(schema["properties"])
        return httpx.Response(
            200,
            json={
                "status": "completed",
                "output": [
                    {
                        "type": "message",
                        "role": "assistant",
                        "content": [
                            {
                                "type": "output_text",
                                "text": json.dumps({"tool": "lookup_order"}),
                            }
                        ],
                    }
                ],
                "usage": {"input_tokens": 123, "output_tokens": 12},
            },
        )

    monkeypatch.setattr(httpx.Client, "post", post)
    with collect_usage() as usage:
        choice = grok_decision(
            settings, SupportRequest(query="Order?", customer_id="CUS-0001"), [], 20
        )
    assert choice.tool == "lookup_order"
    assert usage[0]["input_tokens"] == 123
