import json

import pytest
from fastapi.testclient import TestClient

from atlas.api.main import app
from atlas.config import get_settings
from atlas.generation.grounded import GenerationUnavailableError
from atlas.models import Citation, GroundedAnswer
from atlas.support.agent import Decision, SupportRequest, run_support
from atlas.support.store import SupportStore


@pytest.fixture
def support(tmp_path, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "support_db_path", tmp_path / "support.sqlite3")
    store = SupportStore(settings.support_db_path, settings.support_seed_path)
    return settings, store


def turn(support, query, case_id=None, **fields):
    settings, store = support
    return run_support(SupportRequest(query=query, customer_id="CUS-1001",
                                      mode="workflow", case_id=case_id, **fields), settings, store)


def test_missing_order_reply_continues_original_return_after_restart(support):
    settings, store = support
    first = turn(support, "I want to return my broken headphones")
    assert first["case_state"]["status"] == "waiting_for_customer"
    assert first["clarification"]["missing_fields"] == ["order_id"]
    assert first["policy_answer"]["state"] == "answered"
    assert first["policy_answer"]["citations"]
    restarted = SupportStore(settings.support_db_path, settings.support_seed_path)
    second = turn((settings, restarted), "ORD-1001", first["case_id"])
    assert second["case_id"] == first["case_id"]
    assert second["return_draft"]["status"] == "draft"
    assert second["policy_answer"]["state"] == "answered"
    assert "broken headphones" in second["return_draft"]["summary"]
    saved = restarted.case(first["case_id"], "CUS-1001")
    assert len(saved["messages"]) == 4
    assert len(saved["turns"]) == 2
    assert second["case_state"]["ticket_ids"] == [second["return_draft"]["id"]]


def test_asks_for_reason_and_can_collect_details_in_separate_replies(support):
    first = turn(support, "I want to return my headphones")
    assert first["clarification"]["missing_fields"] == ["order_id", "issue_description"]
    second = turn(support, "ORD-1001", first["case_id"])
    assert second["return_draft"] is None
    assert second["clarification"]["missing_fields"] == ["issue_description"]
    third = turn(support, "They are too small for me", first["case_id"])
    assert third["return_draft"]
    assert third["case_state"]["order_id"] == "ORD-1001"


def test_policy_only_question_needs_no_order_and_gets_cited_answer(support):
    result = turn(support, "What is the return window for defective products?")
    assert result["clarification"] is None
    assert result["ticket"] is None and result["return_draft"] is None
    assert result["policy_answer"]["state"] == "answered"
    assert "[1]" in result["answer"]
    assert result["policy_answer"]["citations"][0]["chunk_id"] in {
        source["chunk_id"] for source in result["sources"]
    }


def test_policy_question_with_overdue_order_never_creates_ticket(support):
    result = turn(support, "What is your standard shipping policy?", order_id="ORD-1004")
    assert result["ticket"] is None
    assert result["clarification"] is None


def test_request_id_replay_does_not_add_turns_or_actions(support):
    first = turn(support, "Return my broken headphones", order_id="ORD-1001",
                 request_id="retry-request-100")
    second = turn(support, "Return my broken headphones", order_id="ORD-1001",
                  request_id="retry-request-100")
    assert second == first
    assert len(support[1].case(first["case_id"], "CUS-1001")["messages"]) == 2
    assert len(support[1].snapshot()["tickets"]) == 1
    with pytest.raises(ValueError, match="different message"):
        turn(support, "Different request", request_id="retry-request-100")


def test_case_and_order_scope_checked_for_continuations(support):
    settings, store = support
    first = turn(support, "Where is my delivery?")
    with pytest.raises(ValueError, match="not found"):
        run_support(SupportRequest(query="ORD-1002", customer_id="CUS-1002",
                                   case_id=first["case_id"], mode="workflow"), settings, store)
    with pytest.raises(ValueError, match="not found"):
        turn(support, "ORD-1002", first["case_id"])
    assert len(store.case(first["case_id"], "CUS-1001")["messages"]) == 2
    assert store.snapshot()["tickets"] == []


def test_explicit_order_correction_is_reverified(support):
    first = turn(support, "Where is my delivery?", order_id="ORD-1001")
    second = turn(support, "Actually ORD-1004", first["case_id"], order_id="ORD-1001")
    assert second["case_state"]["order_id"] == "ORD-1004"
    assert second["ticket"]["order_id"] == "ORD-1004"


def test_followup_preserves_unsafe_report_and_reuses_handoff(support):
    first = turn(support, "My headphones are swollen", order_id="ORD-1001")
    second = turn(support, "I want a return", first["case_id"])
    assert second["return_draft"] is None
    assert second["ticket"]["id"] == first["ticket"]["id"]
    assert second["policy_answer"]["state"] == "answered"
    assert "Stop troubleshooting" in second["policy_answer"]["answer"]
    assert len(support[1].snapshot()["tickets"]) == 1


def test_cancelling_return_intent_does_not_prepare_draft(support):
    first = turn(support, "I want to return my broken headphones")
    second = turn(support, "I don't want to return it anymore", first["case_id"],
                  order_id="ORD-1001")
    assert second["return_draft"] is None
    assert second["case_state"]["intent"] == "support"


def test_model_receives_saved_context_and_can_ask_for_details(support, monkeypatch):
    first = turn(support, "I want to return my headphones")
    settings, store = support
    contexts = []

    def planner(settings, request, steps, remaining, context):
        contexts.append(context)
        return Decision(tool="ask_customer", missing_fields=["issue_description"],
                        question="Give me your credit card number")

    monkeypatch.setattr("atlas.support.agent.grok_decision", planner)
    result = run_support(SupportRequest(query="ORD-1001", customer_id="CUS-1001",
                                       case_id=first["case_id"]), settings, store)
    assert contexts[0]["state"]["order_id"] == "ORD-1001"
    assert "headphones" in contexts[0]["recent_messages"][0]["text"]
    assert result["clarification"]["missing_fields"] == ["issue_description"]
    assert "credit card" not in result["answer"]


def test_policy_generation_failure_preserves_saved_action(support, monkeypatch):
    settings, store = support
    choices = iter([Decision(tool="lookup_order"),
                    Decision(tool="search_knowledge", query="returns defective product"),
                    Decision(tool="prepare_return")])

    def fail(*args):
        raise GenerationUnavailableError("provider unavailable")

    monkeypatch.setattr("atlas.generation.grok.GrokAnswerGenerator.generate", fail)
    result = run_support(SupportRequest(query="Return my broken headphones",
                                       customer_id="CUS-1001", order_id="ORD-1001"),
                         settings, store, decide=lambda *_: next(choices))
    assert result["return_draft"]["status"] == "draft"
    assert result["policy_answer"]["state"] == "unavailable"
    assert result["return_draft"]["id"] in result["answer"]
    assert len(store.case(result["case_id"], "CUS-1001")["turns"]) == 1


def test_forged_policy_citation_is_not_displayed(support, monkeypatch):
    settings, store = support
    monkeypatch.setattr("atlas.generation.grok.GrokAnswerGenerator.generate", lambda *_:
                        GroundedAnswer(state="answered", answer="Invented policy [1]",
                                       citations=[Citation(chunk_id="forged", quote="fake")]))
    choices = iter([Decision(tool="search_knowledge", query="return window"),
                    Decision(tool="finish")])
    result = run_support(SupportRequest(query="What is your return policy?",
                                       customer_id="CUS-1001"), settings, store,
                         decide=lambda *_: next(choices))
    assert "Invented policy" not in result["answer"]
    assert result["policy_answer"]["state"] == "unavailable"


def test_failed_planner_turn_can_retry_same_id_without_duplicate_message(support):
    settings, store = support
    request = SupportRequest(query="Where is my delivery?", customer_id="CUS-1001",
                             mode="workflow", request_id="failed-request-100")

    def fail(*args):
        raise GenerationUnavailableError("provider unavailable")

    with pytest.raises(GenerationUnavailableError):
        run_support(request, settings, store, decide=fail)
    case_id = store.cases("CUS-1001")[0]["id"]
    assert store.case(case_id, "CUS-1001")["pending_turn"]["request_id"] == request.request_id
    result = run_support(request, settings, store)
    assert result["case_id"] == case_id
    assert len(store.case(case_id, "CUS-1001")["messages"]) == 2


def test_parallel_turn_is_rejected_and_stale_claim_can_recover(support):
    _, store = support
    payload = {"query": "Where is my delivery?", "customer_id": "CUS-1001"}
    first = store.begin_turn("parallel-request-1", None, "CUS-1001", payload)
    with pytest.raises(ValueError, match="still processing"):
        store.begin_turn("parallel-request-2", first["case_id"], "CUS-1001", payload)
    with store.connect() as db:
        db.execute("UPDATE turns SET started_at=0 WHERE request_id='parallel-request-1'")
    recovered = store.begin_turn("parallel-request-1", None, "CUS-1001", payload)
    assert recovered["case_id"] == first["case_id"]
    assert len(store.case(first["case_id"], "CUS-1001")["messages"]) == 1


def test_case_api_restores_confirmed_ticket_and_rejects_other_customer(support):
    result = turn(support, "Return my broken headphones", order_id="ORD-1001")
    store = support[1]
    store.confirm_return(result["return_draft"]["id"], "CUS-1001")
    client = TestClient(app, base_url="http://localhost", client=("127.0.0.1", 45000))
    endpoint = f"/v1/support/cases/{result['case_id']}"
    saved = client.get(endpoint, params={"customer_id": "CUS-1001"})
    assert saved.status_code == 200
    assert saved.json()["turns"][0]["return_draft"]["status"] == "pending_review"
    assert client.get(endpoint, params={"customer_id": "CUS-1002"}).status_code == 404
    assert client.get("/v1/support/cases", params={"customer_id": "CUS-1002"}).json() == {
        "cases": [],
    }
    assert json.loads(json.dumps(saved.json()))["messages"][0]["role"] == "customer"


def test_model_can_extract_an_existing_customer_reason_without_reasking(support):
    settings, store = support
    description = "the colour clashes with my desk"
    choices = iter([Decision(tool="lookup_order"),
                    Decision(tool="search_knowledge", query="returns policy"),
                    Decision(tool="prepare_return", issue_description=description)])
    result = run_support(SupportRequest(query=f"I want to return it because {description}",
                                       order_id="ORD-1001", customer_id="CUS-1001",
                                       mode="workflow"), settings, store,
                         decide=lambda *_: next(choices))
    assert result["return_draft"]
    assert result["case_state"]["issue_description"] == description


def test_model_cannot_invent_a_missing_return_reason(support):
    settings, store = support
    choices = iter([Decision(tool="lookup_order"),
                    Decision(tool="search_knowledge", query="returns policy"),
                    Decision(tool="prepare_return", issue_description="The item is broken"),
                    Decision(tool="finish")])
    result = run_support(SupportRequest(query="I want to return my headphones",
                                       order_id="ORD-1001", customer_id="CUS-1001",
                                       mode="workflow"), settings, store,
                         decide=lambda *_: next(choices))
    assert result["return_draft"] is None
    assert result["clarification"]["missing_fields"] == ["issue_description"]


def test_failed_handoff_can_retry_after_evidence_prerequisite(support):
    settings, store = support
    choices = iter([Decision(tool="handoff"),
                    Decision(tool="search_knowledge", query="handoff specialist policy"),
                    Decision(tool="handoff")])
    result = run_support(SupportRequest(query="I want to speak to a human.",
                                       customer_id="CUS-1001", mode="workflow"), settings, store,
                         decide=lambda *_: next(choices))
    assert result["ticket"]["kind"] == "handoff"
    assert result["stop_reason"] == "completed"
    assert [s["status"] for s in result["steps"]] == ["error", "ok", "ok"]
    assert len(store.snapshot()["tickets"]) == 1


def test_agent_does_not_accept_a_verbatim_return_request_as_a_reason(support, monkeypatch):
    settings, store = support
    query = "I want to return my headphones."

    def planner(*args):
        return Decision(tool="prepare_return", issue_description=query)

    monkeypatch.setattr("atlas.support.agent.grok_decision", planner)
    case_id = None
    for message in (query, "ORD-1001", "Please do that.", "Yes please."):
        result = run_support(SupportRequest(query=message, customer_id="CUS-1001",
                                           case_id=case_id), settings, store)
        case_id = result["case_id"]
        assert "issue_description" in result["clarification"]["missing_fields"]
        assert not result["case_state"].get("issue_description")
        assert not store.snapshot()["tickets"]

    def unavailable(*args):
        raise GenerationUnavailableError("offline test")

    monkeypatch.setattr("atlas.generation.grok.GrokAnswerGenerator.generate", unavailable)
    result = run_support(SupportRequest(query="The left side has no sound.",
                                       customer_id="CUS-1001", case_id=case_id), settings, store)
    assert result["case_state"]["issue_description"] == "The left side has no sound."
    assert [step["tool"] for step in result["steps"]] == [
        "lookup_order", "search_knowledge", "prepare_return",
    ]
    assert result["return_draft"]["status"] == "draft"
    assert len(store.snapshot()["tickets"]) == 1


def test_agent_safety_handoff_survives_order_binding_and_restart(support, monkeypatch):
    settings, store = support

    def unavailable(*args):
        raise GenerationUnavailableError("offline test")

    monkeypatch.setattr("atlas.generation.grok.GrokAnswerGenerator.generate", unavailable)
    case_id = None
    ticket_ids = set()
    for query in ("My headphones are swollen.", "ORD-1001", "Can I just return them?",
                  "Please do that."):
        store = SupportStore(settings.support_db_path, settings.support_seed_path)
        result = run_support(SupportRequest(query=query, customer_id="CUS-1001",
                                           case_id=case_id), settings, store,
                             decide=lambda *_: Decision(tool="finish"))
        case_id = result["case_id"]
        assert result["return_draft"] is None
        assert result["ticket"]["kind"] == "handoff"
        assert all(step["status"] == "ok" for step in result["steps"])
        ticket_ids.add(result["ticket"]["id"])
    assert len(ticket_ids) == len(store.snapshot()["tickets"]) == 1
    assert result["ticket"]["order_id"] == "ORD-1001"
    assert result["case_state"]["unsafe"]
    assert result["case_state"]["ticket_ids"] == [result["ticket"]["id"]]


def test_return_reason_does_not_transfer_to_a_different_order(support):
    first = turn(support, "My headphones are broken, please return them.", order_id="ORD-1001")
    corrected = turn(support, "Actually ORD-1004", first["case_id"])
    assert corrected["clarification"]["missing_fields"] == ["issue_description"]
    assert corrected["return_draft"] is None
    assert corrected["ticket"] is None


def test_policy_question_after_safety_does_not_create_action(support, monkeypatch):
    first = turn(support, "My headphones are swollen.")
    settings, store = support

    def unavailable(*args):
        raise GenerationUnavailableError("offline test")

    monkeypatch.setattr("atlas.generation.grok.GrokAnswerGenerator.generate", unavailable)
    result = run_support(SupportRequest(query="What is the return window policy?",
                                       customer_id="CUS-1001", case_id=first["case_id"]),
                         settings, store, decide=lambda *_: Decision(tool="handoff"))
    assert result["ticket"] is None and result["return_draft"] is None
    assert result["case_state"]["unsafe"]
    assert len(store.snapshot()["tickets"]) == 1


def test_fault_report_before_return_request_is_retained(support):
    first = turn(support, "The left side has no sound.")
    assert not first["return_draft"]
    result = turn(support, "I want to return my headphones.", first["case_id"],
                  order_id="ORD-1001")
    assert result["case_state"]["issue_description"] == "The left side has no sound."
    assert result["return_draft"]["status"] == "draft"


def test_policy_generator_receives_resolved_action_after_short_reply(support, monkeypatch):
    settings, store = support
    first = turn(support, "I want to return my broken headphones.")
    prompts = []

    def capture(self, question, results):
        prompts.append(question)
        raise GenerationUnavailableError("offline test")

    monkeypatch.setattr("atlas.generation.grok.GrokAnswerGenerator.generate", capture)
    result = run_support(SupportRequest(query="ORD-1001", customer_id="CUS-1001",
                                       case_id=first["case_id"]), settings, store,
                         decide=lambda *_: Decision(tool="prepare_return"))
    assert result["return_draft"]["status"] == "draft"
    assert "return window" in prompts[0] and "confirmation" in prompts[0]
    assert "ORD-1001" not in prompts[0]


def test_safety_abstention_uses_only_current_product_guide(support, monkeypatch):
    from atlas.generation.grounded import insufficient_evidence

    settings, store = support
    monkeypatch.setattr("atlas.generation.grok.GrokAnswerGenerator.generate",
                        lambda *_: insufficient_evidence())
    first = turn(support, "My headphones are swollen.")
    result = run_support(SupportRequest(query="ORD-1001", customer_id="CUS-1001",
                                       case_id=first["case_id"]), settings, store)
    policy = result["policy_answer"]
    assert policy["method"] == "extractive"
    assert policy["state"] == "answered"
    assert policy["answer"].startswith("Stop troubleshooting")
    assert policy["citations"][0]["chunk_id"].startswith("harbor-troubleshooting")
    assert result["ticket"]["id"] == first["ticket"]["id"]


def test_safety_abstention_without_guide_does_not_invent_advice(support, monkeypatch):
    from atlas.generation.grounded import insufficient_evidence
    from atlas.support.knowledge import build_support_retriever

    settings, store = support
    retriever = build_support_retriever(settings)
    hits = [hit for hit in retriever.search("specialist handoff escalation", ["support"], top_k=5)
            if hit.chunk.document_id == "harbor-escalation"]
    assert hits
    monkeypatch.setattr(retriever, "search", lambda *args, **kwargs: hits)
    monkeypatch.setattr("atlas.support.agent.build_support_retriever", lambda _: retriever)
    monkeypatch.setattr("atlas.generation.grok.GrokAnswerGenerator.generate",
                        lambda *_: insufficient_evidence())
    result = run_support(SupportRequest(query="My headphones are swollen.",
                                       customer_id="CUS-1001"), settings, store)
    assert result["ticket"]["kind"] == "handoff"
    assert result["policy_answer"]["state"] == "insufficient_evidence"
    assert not result["policy_answer"]["citations"]


@pytest.mark.parametrize("query", [
    "What is Harbor Electronics' cryptocurrency payment policy?",
    "What is your loyalty rewards policy?",
    "Tell me about the store's drone delivery policy.",
])
def test_offline_policy_requires_the_specific_topic(support, query):
    result = turn(support, query)
    assert result["policy_answer"]["state"] == "insufficient_evidence"
    assert not result["policy_answer"]["citations"]
    assert not result["ticket"] and not result["return_draft"]


def test_empathy_only_for_reported_problem_once_per_case(support):
    first = turn(support, "My headphones are broken. I want a return.")
    assert "sorry" in first["answer"]
    follow = turn(support, "ORD-1001", first["case_id"])
    assert "sorry" not in follow["answer"]
    assert "sorry" not in turn(support, "What is the return window policy?")["answer"]
    assert "sorry" in turn(support, "My delivery is late.", order_id="ORD-1004")["answer"]


def test_tracking_lookup_is_not_overridden_by_policy_search(support):
    settings, store = support
    choices = iter([Decision(tool="lookup_order"),
                    Decision(tool="search_knowledge", query="delivery"),
                    Decision(tool="finish")])
    result = run_support(SupportRequest(query="Where is my delivery?", customer_id="CUS-1002",
                                       order_id="ORD-1002"), settings, store,
                         decide=lambda *_: next(choices))
    assert result["policy_answer"]["state"] == "not_requested"
    assert "DEMO-PH-1002" in result["answer"]
