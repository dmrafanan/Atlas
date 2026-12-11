import base64
import hashlib
import hmac
import json
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from types import SimpleNamespace

import fitz
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError
from sqlalchemy import func, select

from atlas.api import main
from atlas.employee import agent as orchestration
from atlas.employee.models import AgentRequest, Decision, LeaveDetails
from atlas.employee.store import get_store
from atlas.generation.grounded import GenerationUnavailableError
from atlas.security.identity import Principal


def signed(user="one", groups=None, role="agent"):
    encoded = (
        base64.urlsafe_b64encode(
            json.dumps(
                {
                    "sub": user,
                    "groups": groups or ["employees"],
                    "role": role,
                    "aud": "atlas-knowledge",
                    "exp": time.time() + 90,
                }
            ).encode()
        )
        .decode()
        .rstrip("=")
    )
    signature = (
        base64.urlsafe_b64encode(hmac.new(b"k" * 48, encoded.encode(), hashlib.sha256).digest())
        .decode()
        .rstrip("=")
    )
    return {"Authorization": f"Bearer {encoded}.{signature}"}


@pytest.fixture
def employee(tmp_path, monkeypatch):
    import os

    test_url = os.environ.get("ATLAS_TEST_EMPLOYEE_DATABASE_URL")
    if test_url:
        pg = get_store(test_url)
        pg.initialize()
        # This variable must point to a dedicated test database. Never a hosted project.
        with pg.transaction() as db:
            for table in reversed(pg.meta.sorted_tables):
                db.execute(table.delete())
    for key, value in {
        "environment": "production",
        "knowledge_secret": SecretStr("k" * 48),
        "employee_database_url": test_url or f"sqlite:///{tmp_path}/employees.db",
        "knowledge_db_path": tmp_path / "chats.db",
        "chunks_path": tmp_path / "chunks.jsonl",
        "pdf_upload_dir": tmp_path / "uploads",
        "retrieval_mode": "local_hybrid",
        "embedding_provider": "hashing",
        "embedding_model": "hashing-v1",
        "embedding_dimensions": 256,
        "generation_provider": "extractive",
        "answer_min_lexical_score": 0.5,
    }.items():
        monkeypatch.setattr(main.settings, key, value)
    store = get_store(main.settings.employee_database_url)
    future = date(date.today().year + 1, 2, 1)
    while future.weekday() != 0:
        future += timedelta(days=1)
    for owner in ["one", "two"]:
        for year in [date.today().year, future.year]:
            store.provision(owner, "engineering", year, 20, 10)
    client = TestClient(main.app, base_url="https://knowledge.example")
    with fitz.open() as doc:
        doc.new_page().insert_text(
            (60, 60),
            "Annual leave policy: Employees receive 20 days of "
            "annual leave. Sick leave entitlement is 10 days.",
        )
        response = client.post(
            "/v1/documents/import?filename=leave.pdf",
            content=doc.tobytes(),
            headers={**signed(role="admin"), "Content-Type": "application/pdf"},
        )
    assert response.status_code == 200, response.text
    details = LeaveDetails(
        start_date=future,
        end_date=future + timedelta(days=1),
        leave_type="annual",
        reason="Family holiday",
    )
    return SimpleNamespace(
        client=client,
        store=store,
        leave=details,
        document=response.json()["document"]["document_id"],
    )


def body(employee, **updates):
    return {
        "query": "Please prepare my annual leave request",
        "request_id": "request-0001",
        "mode": "workflow",
        "leave": employee.leave.model_dump(mode="json"),
        **updates,
    }


def run(employee, **updates):
    response = employee.client.post("/v1/agent", headers=signed(), json=body(employee, **updates))
    assert response.status_code == 200, response.text
    return response.json()


def count(employee, table):
    with employee.store.engine.connect() as db:
        return db.execute(select(func.count()).select_from(table)).scalar_one()


def confirm(employee, draft_id, decision="confirm", user="one", groups=None):
    return employee.client.post(
        f"/v1/agent/approvals/{draft_id}", headers=signed(user, groups), json={"decision": decision}
    )


def test_authenticated_flow_requires_review_and_retries_do_not_duplicate(employee):
    result = run(employee)
    assert result["stop_reason"] == "awaiting_confirmation"
    assert [s["tool"] for s in result["steps"]] == [
        "search_employee_documents",
        "get_leave_balance",
        "check_leave_calendar",
        "submit_leave_request",
    ]
    assert result["sources"] and result["approval"]["working_days"] == 2
    assert count(employee, employee.store.leaves) == 0
    assert run(employee)["approval"]["id"] == result["approval"]["id"]
    assert count(employee, employee.store.drafts) == 1
    draft_id = result["approval"]["id"]
    assert confirm(employee, draft_id).json()["status"] == "pending"
    assert confirm(employee, draft_id).status_code == 200
    assert count(employee, employee.store.leaves) == 1
    assert run(employee)["approval"]["status"] == "submitted"
    balance = employee.store.get_balance("one", employee.leave.start_date.year)
    assert balance["balances"]["annual"]["available"] == 18
    assert (
        employee.client.post(
            "/v1/agent", headers=signed(), json=body(employee, query="changed")
        ).status_code
        == 409
    )


def test_identity_provisioning_and_payload_authorization(employee, monkeypatch):
    client = employee.client
    assert client.post("/v1/agent", json=body(employee)).status_code == 401
    assert (
        client.post("/v1/agent", headers=signed("outsider"), json=body(employee)).status_code == 403
    )
    assert (
        client.post(
            "/v1/agent", headers=signed(), json=body(employee, user_id="two", user_groups=["hr"])
        ).status_code
        == 422
    )
    monkeypatch.setattr(main.settings, "knowledge_secret", SecretStr(""))
    monkeypatch.setattr(main.settings, "environment", "development")
    assert client.post("/v1/agent", json=body(employee)).status_code == 401


def test_approvals_and_history_are_owner_and_scope_bound(employee):
    result = run(employee)
    draft_id, chat = result["approval"]["id"], result["conversation_id"]
    assert confirm(employee, draft_id, user="two").status_code == 404
    assert confirm(employee, draft_id, groups=["employees", "finance"]).status_code == 404
    assert employee.client.get(f"/v1/agent/chats/{chat}", headers=signed("two")).status_code == 404
    assert employee.client.get(f"/v1/agent/chats/{chat}", headers=signed()).status_code == 200
    assert (
        employee.client.post(
            "/v1/agent",
            headers=signed("two"),
            json=body(employee, request_id="other-request", conversation_id=chat),
        ).status_code
        == 404
    )
    assert count(employee, employee.store.leaves) == 0


def test_cancel_expiry_inactive_and_revalidation(employee):
    draft_id = run(employee)["approval"]["id"]
    assert confirm(employee, draft_id, "cancel").json()["status"] == "cancelled"
    assert confirm(employee, draft_id, "cancel").status_code == 200
    assert confirm(employee, draft_id).status_code == 409
    second = run(employee, request_id="second-request")["approval"]["id"]
    with employee.store.transaction() as db:
        db.execute(
            employee.store.drafts.update()
            .where(employee.store.drafts.c.id == second)
            .values(expires=time.time() - 1)
        )
    assert confirm(employee, second).status_code == 409
    third = run(employee, request_id="third-request")["approval"]["id"]
    employee.store.provision("one", "engineering", employee.leave.start_date.year, 1, 10)
    assert confirm(employee, third).status_code == 422
    with employee.store.transaction() as db:
        db.execute(
            employee.store.employees.update()
            .where(employee.store.employees.c.owner == "one")
            .values(active=False)
        )
    assert confirm(employee, third).status_code == 403
    assert count(employee, employee.store.leaves) == 0


def test_concurrent_confirmation_and_overlaps_are_atomic(employee):
    first = run(employee)["approval"]["id"]
    second = run(employee, request_id="second-request")["approval"]["id"]
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda d: confirm(employee, d).status_code, [first, second]))
    assert sorted(results) == [200, 409]
    assert count(employee, employee.store.leaves) == 1
    calendar = employee.store.calendar("two", employee.leave)
    assert calendar["team_overlaps"] == 1
    assert "one" not in json.dumps(calendar) and "Family" not in json.dumps(calendar)


def test_policy_revocation_invalidates_draft_saved_answer_and_nested_tool_evidence(employee):
    result = run(employee)
    response = employee.client.post(
        f"/v1/documents/{employee.document}/permissions",
        headers=signed(role="admin"),
        json={"groups": ["hr"]},
    )
    assert response.status_code == 200
    assert confirm(employee, result["approval"]["id"]).status_code == 409
    replay = run(employee)
    assert replay["sources"] == [] and replay["steps"] == [] and replay["approval"] is None
    assert "20 days" not in json.dumps(replay)


def test_clarification_no_model_default_fallback_and_failure_retry(employee):
    clarification = run(employee, leave=None, query="Submit leave tomorrow")
    assert clarification["clarification"] and not clarification["approval"]
    failed = employee.client.post(
        "/v1/agent",
        headers=signed(),
        json=body(employee, mode="agent", request_id="failed-request"),
    )
    assert failed.status_code == 503
    assert count(employee, employee.store.traces) == 2
    assert count(employee, employee.store.leaves) == 0
    assert (
        employee.client.post(
            "/v1/agent",
            headers=signed(),
            json=body(employee, mode="agent", request_id="failed-request"),
        ).status_code
        == 503
    )


def test_model_cannot_skip_prerequisites_or_execute_confirmation(employee):
    request = AgentRequest.model_validate(body(employee, mode="agent"))
    result = orchestration.run_agent(
        request,
        Principal("one", ["employees"], False),
        main.settings,
        employee.store,
        choose=lambda *_: Decision(tool="submit_leave_request", query="", question=""),
    )
    assert result["stop_reason"] == "repeated_tool"
    assert result["steps"][0]["status"] == "error"
    assert not result["approval"] and count(employee, employee.store.leaves) == 0
    with pytest.raises(ValidationError):
        Decision(tool="confirm", query="", question="")


def test_bounded_followups_and_repeated_tools(employee):
    first = run(employee, leave=None, query="What is annual leave policy?")
    seen = []

    def choose(request, steps, history):
        seen.extend(history)
        return Decision(tool="get_leave_balance", query="", question="")

    result = orchestration.run_agent(
        AgentRequest.model_validate(
            body(
                employee,
                request_id="follow-up-0001",
                conversation_id=first["conversation_id"],
                leave=None,
            )
        ),
        Principal("one", ["employees"], False),
        main.settings,
        employee.store,
        choose=choose,
    )
    assert "What is annual leave policy?" in seen
    assert result["stop_reason"] == "repeated_tool"
    assert len(result["steps"]) == 1


@pytest.mark.parametrize(
    "change",
    [
        {"end_date": "2020-01-01"},
        {"leave_type": "unlimited"},
        {"reason": ""},
        {"employee_id": "two"},
    ],
)
def test_leave_form_validation(employee, change):
    assert (
        employee.client.post(
            "/v1/agent",
            headers=signed(),
            json=body(employee, leave={**employee.leave.model_dump(mode="json"), **change}),
        ).status_code
        == 422
    )


def test_planner_gemini_schema_and_failure_contract(employee, monkeypatch):
    import httpx

    from atlas.employee.planner import decide

    monkeypatch.setattr(main.settings, "generation_provider", "gemini")
    monkeypatch.setattr(main.settings, "generation_model", "gemini-test")
    monkeypatch.setattr(main.settings, "gemini_api_key", SecretStr("test-key"))
    request = AgentRequest.model_validate(body(employee, mode="agent"))

    def post(self, url, **kwargs):
        assert kwargs["headers"] == {"x-goog-api-key": "test-key"}
        assert "test-key" not in url
        schema = kwargs["json"]["generationConfig"]["responseJsonSchema"]
        assert schema["additionalProperties"] is False
        assert set(schema["required"]) == {"tool", "query", "question"}
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json={
                "candidates": [
                    {
                        "finishReason": "STOP",
                        "content": {
                            "parts": [
                                {
                                    "text": json.dumps(
                                        {"tool": "get_leave_balance", "query": "", "question": ""}
                                    )
                                }
                            ]
                        },
                    }
                ]
            },
        )

    monkeypatch.setattr(httpx.Client, "post", post)
    assert decide(main.settings, request, [], [], 20)[0].tool == "get_leave_balance"
    monkeypatch.setattr(
        httpx.Client,
        "post",
        lambda *a, **k: (_ for _ in ()).throw(httpx.ReadTimeout("test-key must never be exposed")),
    )
    with pytest.raises(GenerationUnavailableError, match="employee planner") as error:
        decide(main.settings, request, [], [], 20)
    assert "test-key" not in str(error.value)


def test_failed_retries_consume_quota_but_completed_replays_are_free(employee):
    result = run(employee)
    with employee.store.transaction() as db:
        db.execute(
            employee.store.quotas.update()
            .where(employee.store.quotas.c.owner == "one")
            .values(count=29)
        )
    response = employee.client.post(
        "/v1/agent",
        headers=signed(),
        json=body(employee, mode="agent", request_id="failed-with-budget"),
    )
    assert response.status_code == 503
    assert (
        employee.client.post(
            "/v1/agent",
            headers=signed(),
            json=body(employee, mode="agent", request_id="failed-with-budget"),
        ).status_code
        == 429
    )
    assert run(employee)["trace_id"] == result["trace_id"]


def test_cost_estimate_counts_thinking_and_reports_unknown_prices(employee, monkeypatch):
    from atlas.employee.agent import estimate_cost

    usage = [{"reported": True, "input_tokens": 1000, "output_tokens": 200, "thinking_tokens": 100}]
    assert estimate_cost(usage, main.settings)["amount"] is None
    monkeypatch.setattr(main.settings, "employee_input_usd_per_million", 1)
    monkeypatch.setattr(main.settings, "employee_output_usd_per_million", 2)
    assert estimate_cost(usage, main.settings)["amount"] == 0.0016


def test_openai_planner_validates_schema_and_records_usage(employee, monkeypatch):
    import openai

    from atlas.employee.planner import decide
    from atlas.generation.usage import collect_usage

    monkeypatch.setattr(main.settings, "generation_provider", "openai")
    monkeypatch.setattr(main.settings, "openai_api_key", SecretStr("test-only"))

    class Client:
        def __init__(self, **kwargs):
            assert kwargs["max_retries"] == 0 and kwargs["timeout"] <= 25
            self.responses = self

        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def create(self, **kwargs):
            assert kwargs["store"] is False
            assert kwargs["text"]["format"]["strict"] is True
            return SimpleNamespace(
                status="completed",
                output_text=json.dumps({"tool": "get_leave_balance", "query": "", "question": ""}),
                usage=SimpleNamespace(
                    model_dump=lambda: {"input_tokens": 123, "output_tokens": 12}
                ),
            )

    monkeypatch.setattr(openai, "OpenAI", Client)
    with collect_usage() as usage:
        choice, _ = decide(
            main.settings, AgentRequest.model_validate(body(employee, mode="agent")), [], [], 20
        )
    assert choice.tool == "get_leave_balance"
    assert usage[0]["input_tokens"] == 123


def test_failure_traces_exclude_messages_and_credentials(employee):
    employee.client.post(
        "/v1/agent", headers=signed(), json=body(employee, mode="agent", request_id="trace-failure")
    )
    with employee.store.engine.connect() as db:
        trace = db.execute(select(employee.store.traces)).mappings().one()
    assert trace["status"] == "failed"
    assert "Family holiday" not in trace["metrics"]
    assert "annual leave request" not in trace["metrics"]
    assert json.loads(trace["metrics"])["error_type"] == "GenerationUnavailableError"


def test_multiple_document_searches_keep_citation_numbers_unambiguous(employee, monkeypatch):
    from atlas.ingestion.pipeline import load_chunks

    chunk = load_chunks(main.settings.chunks_path)[0]

    def ask(query, groups, top_k):
        quote = "Annual leave policy:" if query == "first query" else "Employees receive 20 days"
        source = {
            "chunk_id": chunk.chunk_id,
            "document_id": chunk.document_id,
            "title": chunk.title,
            "version": chunk.version,
            "page_number": chunk.page_number,
            "quote": quote,
        }
        return SimpleNamespace(
            model_dump=lambda **_: {
                "state": "answered",
                "answer": f"{quote} [1]",
                "sources": [source],
            }
        )

    monkeypatch.setattr(orchestration, "build_rag_service", lambda _: SimpleNamespace(ask=ask))

    def choose(request, steps, history):
        tools = [
            Decision(tool="search_employee_documents", query="first query", question=""),
            Decision(tool="search_employee_documents", query="second query", question=""),
            Decision(tool="finish", query="", question=""),
        ]
        return tools[len(steps)]

    result = orchestration.run_agent(
        AgentRequest.model_validate(body(employee, leave=None, mode="agent")),
        Principal("one", ["employees"], False),
        main.settings,
        employee.store,
        choose=choose,
    )
    assert "Annual leave policy: [1]" in result["answer"]
    assert "Employees receive 20 days [2]" in result["answer"]
    assert len(result["sources"]) == 2
