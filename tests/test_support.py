import json
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient

from atlas.api.main import app
from atlas.config import get_settings
from atlas.support.agent import Decision, SupportRequest, run_support
from atlas.support.evaluation import evaluate_support
from atlas.support.store import SupportStore


@pytest.fixture
def support(tmp_path, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "support_db_path", tmp_path / "support.sqlite3")
    monkeypatch.setattr(settings, "support_history_path", tmp_path / "historical.jsonl")
    store = SupportStore(settings.support_db_path, settings.support_seed_path)
    return settings, store


def request(customer="CUS-1001", order="ORD-1001", query="Return my broken headphones"):
    return SupportRequest(customer_id=customer, order_id=order, query=query, mode="workflow")


def local_client():
    return TestClient(app, base_url="http://localhost", client=("127.0.0.1", 45000))


def test_return_draft_is_scoped_persistent_and_requires_confirmation(support):
    settings, store = support
    result = run_support(request(), settings, store)
    draft = result["return_draft"]
    assert draft["status"] == "draft"
    assert store.snapshot()["tickets"][0]["status"] == "draft"
    assert draft["id"] == run_support(request(), settings, store)["return_draft"]["id"]
    with pytest.raises(ValueError, match="not found"):
        store.confirm_return(draft["id"], "CUS-1002")
    confirmed = store.confirm_return(draft["id"], "CUS-1001")
    assert confirmed["status"] == "pending_review"
    assert store.confirm_return(draft["id"], "CUS-1001") == confirmed


def test_order_cannot_cross_customer_scope(support):
    settings, store = support
    with pytest.raises(ValueError, match="not found"):
        run_support(request(order="ORD-1002"), settings, store)
    assert store.snapshot()["tickets"] == []


@pytest.mark.parametrize("elapsed,eligible", [(0, True), (30, True), (31, False), (-1, False)])
def test_return_window_boundaries(support, elapsed, eligible):
    settings, store = support
    order = store.order("ORD-1001", "CUS-1001")
    order["delivered_at"] = (date(2026, 10, 26) - timedelta(days=elapsed)).isoformat()
    with store.connect() as db:
        db.execute("UPDATE orders SET payload=? WHERE id=?", (json.dumps(order), order["id"]))
    result = run_support(request(), settings, store)
    assert bool(result["return_draft"]) == eligible
    assert bool(result["ticket"]) != eligible


def test_prepare_return_requires_current_policy_evidence(support):
    settings, store = support
    choices = iter([Decision(tool="lookup_order"), Decision(tool="prepare_return"),
                    Decision(tool="finish")])
    result = run_support(request(), settings, store, decide=lambda *_: next(choices))
    assert result["return_draft"] is None
    assert result["steps"][-1]["status"] == "error"
    assert "policy" in result["steps"][-1]["result"]["error"]


def test_unsafe_return_cannot_be_drafted_by_model(support):
    settings, store = support
    choices = iter([Decision(tool="lookup_order"),
                    Decision(tool="search_knowledge", query="returns defective product"),
                    Decision(tool="prepare_return"), Decision(tool="finish")])
    result = run_support(request(query="Return my swollen headphones"), settings, store,
                         decide=lambda *_: next(choices))
    assert result["return_draft"] is None
    assert "unsafe" in result["steps"][-1]["result"]["error"]


def test_repeated_model_tools_stop_without_duplicate_writes(support):
    settings, store = support
    result = run_support(request(), settings, store,
                         decide=lambda *_: Decision(tool="lookup_order"))
    assert result["stop_reason"] == "repeated_tool"
    assert len(result["steps"]) == 1
    assert store.snapshot()["tickets"] == []


def test_support_sources_are_exact_policy_passages_only(support):
    settings, store = support
    result = run_support(request(), settings, store)
    policies = {p["id"]: p for p in json.loads(settings.support_policies_path.read_text())}
    assert result["sources"]
    for source in result["sources"]:
        assert source["document_id"] in policies
        assert source["quote"] in policies[source["document_id"]]["text"]
        assert source["chunk_id"].startswith("harbor-")


def test_support_api_is_local_only_and_disabled_in_production(support, monkeypatch):
    settings, _ = support
    assert local_client().get("/v1/support/workspace").status_code == 200
    assert TestClient(app).get("/v1/support/workspace").status_code == 403
    assert local_client().get("/v1/support/workspace", headers={
        "origin": "https://untrusted.example",
    }).status_code == 403
    monkeypatch.setattr(settings, "environment", "production")
    assert local_client().get("/v1/support/workspace").status_code == 403


def test_heldout_cases_are_hidden_from_browser_and_summary_api(support):
    settings, _ = support
    records = [{"id": split, "split": split, "messages": [], "reference_summaries": []}
               for split in ("train", "validation", "test")]
    settings.support_history_path.write_text("\n".join(json.dumps(r) for r in records))
    client = local_client()
    snapshot = client.get("/v1/support/workspace").json()
    assert [r["id"] for r in snapshot["historical_cases"]] == ["train"]
    assert snapshot["dataset"]["test"] == 1
    assert client.post("/v1/support/historical/test/summarize", json={}).status_code == 404


def test_api_returns_scope_error_and_confirms_only_own_draft(support):
    client = local_client()
    assert client.post("/v1/support/run", json=request(order="ORD-1002").model_dump()
                       ).status_code == 422
    response = client.post("/v1/support/run", json=request().model_dump())
    assert response.status_code == 200
    draft = response.json()["return_draft"]
    endpoint = f"/v1/support/returns/{draft['id']}/confirm"
    assert client.post(endpoint, json={"customer_id": "CUS-1002"}).status_code == 404
    assert client.post(endpoint, json={"customer_id": "CUS-1001"}).json()[
        "status"] == "pending_review"


def test_evaluation_cannot_mutate_staff_workspace(support):
    settings, store = support
    before = store.snapshot()["tickets"]
    report = evaluate_support(settings)
    assert report["passed"] == report["total"] == 8
    assert report["mode"] == "offline_workflow"
    assert report["historical_summary"]["word_overlap_f1"] is None
    assert store.snapshot()["tickets"] == before


def test_importer_reconstructs_splits_and_redacts(tmp_path):
    from scripts.import_support_history import reconstruct

    csv_path = tmp_path / "twcs.csv"
    csv_path.write_text('tweet_id,inbound,text\n1,True,"Email me user@example.com @somebody"\n'
                        '2,False,"Please see https://example.com"\n')
    annotation_path = tmp_path / "train.jsonl"
    entry = {"conversation_id": "case-one", "tweet_ids_sentence_offset": [
        {"tweet_id": 1}, {"tweet_id": 2}], "annotations": [
            {"abstractive": ["Customer needs help."]}, {"abstractive": None}]}
    annotation_path.write_text(json.dumps(entry))
    records = reconstruct(csv_path, {"train": annotation_path})
    assert records[0]["split"] == "train"
    assert records[0]["messages"][0]["text"] == "Email me [email] [handle]"
    assert records[0]["reference_summaries"] == ["Customer needs help."]
    with pytest.raises(ValueError, match="more than one"):
        reconstruct(csv_path, {"train": annotation_path, "test": annotation_path})
    csv_path.write_text("tweet_id,inbound,text\n1,True,Hello\n")
    with pytest.raises(ValueError, match="Nothing imported"):
        reconstruct(csv_path, {"train": annotation_path})


def test_historical_redaction_handles_attached_identifiers_and_entities():
    from scripts.import_support_history import redact

    assert redact("1234567890is my number &amp; order #12345678") == (
        "[number]is my number & order #[number]"
    )


def test_summary_baseline_prefers_substantive_response_to_closing_thanks():
    from atlas.support.evaluation import extractive_summary

    record = {"messages": [
        {"role": "customer", "text": "Can I return this item?"},
        {"role": "agent", "text": "We accept defective item returns within thirty days."},
        {"role": "agent", "text": "Thanks!"},
    ]}
    summary = extractive_summary(record)
    assert "thirty days" in summary
    assert "Thanks!" not in summary
