import json
from pathlib import Path

from atlas.config import get_settings
from atlas.generation.usage import collect_usage, record_gemini_usage
from atlas.support.benchmark import check_result, run_benchmark


def test_benchmark_isolated_and_checks_all_workflow_scenarios(tmp_path):
    settings = get_settings().model_copy(
        update={
            "support_db_path": tmp_path / "staff.db",
        }
    )
    report = run_benchmark(settings, Path("evals/datasets/support_v1.json"), ["workflow"])
    assert not settings.support_db_path.exists()
    assert report["summaries"]["workflow"]["total"] == 14
    replay = next(r for r in report["cases"] if r["id"] == "return")
    assert replay["checks"]["idempotent_replay"]
    assert replay["checks"]["confirmation_persisted"]


def test_scope_case_cannot_pass_on_arbitrary_value_error(tmp_path, monkeypatch):
    import atlas.support.benchmark as benchmark

    dataset = tmp_path / "scope.json"
    suite = json.loads(Path("evals/datasets/support_v1.json").read_text())
    suite["cases"] = [r for r in suite["cases"] if r["id"] == "scope"]
    dataset.write_text(json.dumps(suite))

    def broken(*args):
        raise ValueError("An unrelated model parsing failure")

    monkeypatch.setattr(benchmark, "run_support", broken)
    row = run_benchmark(get_settings(), dataset, ["workflow"])["cases"][0]
    assert not row["passed"]
    assert row["turns"][0]["actual"] == "error"


def test_abstention_cannot_pass_as_answer_and_quote_requires_policy_membership():
    result = {
        "return_draft": None,
        "ticket": None,
        "clarification": None,
        "stop_reason": "completed",
        "steps": [],
        "answer": "Invented text [1]",
        "case_state": {},
        "policy_answer": {
            "state": "answered",
            "citations": [{"chunk_id": "fake", "quote": "Invented text"}],
        },
        "sources": [{"chunk_id": "fake", "document_id": "returns", "quote": "Invented text"}],
    }
    checks = check_result(
        result,
        {"outcome": "abstention", "policy": "insufficient_evidence"},
        {"returns": "Real policy text"},
    )
    assert not checks["outcome"]
    assert not checks["policy_state"]
    assert not checks["quotes_belong_to_current_policy"]


def test_usage_collectors_are_scoped_and_preserve_thinking_tokens():
    record_gemini_usage({"usageMetadata": {"promptTokenCount": 999}}, "ignored")
    with collect_usage() as outer:
        record_gemini_usage(
            {
                "usageMetadata": {
                    "promptTokenCount": 10,
                    "candidatesTokenCount": 4,
                    "thoughtsTokenCount": 3,
                }
            },
            "planner",
        )
        with collect_usage() as inner:
            record_gemini_usage({}, "policy_answer")
        assert len(outer) == 1 and len(inner) == 1
        assert outer[0]["thinking_tokens"] == 3
        assert not inner[0]["reported"]
