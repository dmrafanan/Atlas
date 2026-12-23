import json
from pathlib import Path

from fastapi.testclient import TestClient

from atlas.api.main import app, settings
from atlas.providers.embeddings import EmbeddingUnavailableError


def test_health_reports_corpus_state(tmp_path: Path) -> None:
    original_path = settings.chunks_path
    settings.chunks_path = tmp_path / "missing.jsonl"
    try:
        response = TestClient(app).get("/health")
    finally:
        settings.chunks_path = original_path

    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert response.json()["corpus_ready"] is False


def test_search_reports_unavailable_model_without_falling_back_to_hashing(monkeypatch) -> None:
    def unavailable(_settings):
        raise EmbeddingUnavailableError("Semantic model is not cached")

    monkeypatch.setattr("atlas.api.main.build_rag_service", unavailable)
    response = TestClient(app).post("/v1/search", json={"query": "vacation"})

    assert response.status_code == 503
    assert "not cached" in response.json()["detail"]


def test_answer_endpoint_returns_validated_citations() -> None:
    response = TestClient(app).post(
        "/v1/answer",
        json={
            "query": "Who approves a purchase over USD 10000?",
            "user_groups": ["employees"],
            "top_k": 5,
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["state"] == "answered"
    assert payload["citation_validation"]["valid"] is True
    assert payload["sources"][0]["document_id"] == "expense-policy-2026"
    assert payload["sources"][0]["quote"] == payload["answer"]
    assert payload["metadata"]["request_id"].startswith("rag_")
    assert payload["metadata"]["retrieved_count"] > 0
    assert payload["metadata"]["latency_ms"] >= 0


def test_answer_endpoint_refuses_missing_evidence() -> None:
    response = TestClient(app).post(
        "/v1/answer",
        json={
            "query": "Does Northstar provide pet insurance?",
            "user_groups": ["employees"],
            "top_k": 5,
        },
    )

    assert response.status_code == 200
    assert response.json()["state"] == "insufficient_evidence"
    assert response.json()["sources"] == []


def test_browser_preflight_allows_local_web_app() -> None:
    response = TestClient(app).options(
        "/v1/answer",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"


def test_document_catalog_filters_by_role_and_version() -> None:
    client = TestClient(app)

    employee_response = client.get(
        "/v1/documents",
        params=[("user_groups", "employees")],
    )
    assert employee_response.status_code == 200
    employee_payload = employee_response.json()
    assert employee_payload["source"] == "local_chunks"
    # Local PDF uploads legitimately extend the corpus. Check the seeded policy
    # contract without depending on how many user documents are present.
    assert employee_payload["total_documents"] == len(employee_payload["documents"])
    assert {
        "employee-handbook-2026", "expense-policy-2026",
        "information-security-policy-2026", "remote-work-policy-2026",
    }.issubset({document["document_id"] for document in employee_payload["documents"]})
    assert "production-deployment-runbook-2026" not in {
        document["document_id"] for document in employee_payload["documents"]
    }

    engineering_response = client.get(
        "/v1/documents",
        params=[("user_groups", "employees"), ("user_groups", "engineering")],
    )
    assert engineering_response.status_code == 200
    assert "production-deployment-runbook-2026" in {
        document["document_id"]
        for document in engineering_response.json()["documents"]
    }

    historical_response = client.get(
        "/v1/documents",
        params=[
            ("user_groups", "employees"),
            ("include_superseded", "true"),
        ],
    )
    assert historical_response.status_code == 200
    assert "employee-handbook-2025" in {
        document["document_id"]
        for document in historical_response.json()["documents"]
    }


def test_evaluation_summary_exposes_saved_runs(tmp_path: Path, monkeypatch) -> None:
    # Local benchmark outputs are ignored by Git. Use isolated API fixtures.
    results = tmp_path / "results"
    results.mkdir()
    smoke = tmp_path / "smoke.json"
    monkeypatch.setattr(settings, "eval_results_path", results)
    monkeypatch.setattr(settings, "load_smoke_path", smoke)
    for i in range(5):
        run = {
            "created_at": f"2026-01-0{i + 1}T00:00:00Z",
            "pipeline": "test",
            "case_count": 23,
            "metrics": {"recall_at_5": i / 4},
        }
        (results / f"test-{i}.json").write_text(json.dumps(run))
    smoke.write_text(json.dumps({
        "created_at": "2026-01-06T00:00:00Z",
        "target": "http://localhost",
        "requests": 50,
        "concurrency": 5,
        "success_count": 50,
        "failure_count": 0,
        "success_rate": 1.0,
        "throughput_requests_per_second": 10,
        "latency_ms": {"p50": 1, "p95": 2, "max": 3},
    }))
    response = TestClient(app).get("/v1/evaluations/latest")

    assert response.status_code == 200
    payload = response.json()
    assert payload["dataset_case_count"] == 23
    assert len(payload["runs"]) >= 5
    assert payload["load_smoke"]["requests"] == 50
    assert payload["load_smoke"]["failure_count"] == 0
    assert any(
        run["metrics"].get("recall_at_5") == 1.0
        for run in payload["runs"]
        if run["kind"] == "retrieval"
    )


def test_document_catalog_reports_missing_corpus(tmp_path: Path) -> None:
    original_path = settings.chunks_path
    settings.chunks_path = tmp_path / "missing.jsonl"
    try:
        response = TestClient(app).get("/v1/documents")
    finally:
        settings.chunks_path = original_path

    assert response.status_code == 503
    assert "Corpus is not ready" in response.json()["detail"]


def test_evaluation_summary_rejects_malformed_artifact(tmp_path: Path) -> None:
    malformed_path = tmp_path / "malformed.json"
    malformed_path.write_text('{"pipeline": "broken"}\n', encoding="utf-8")
    original_path = settings.eval_results_path
    settings.eval_results_path = tmp_path
    try:
        response = TestClient(app).get("/v1/evaluations/latest")
    finally:
        settings.eval_results_path = original_path

    assert response.status_code == 500
    assert response.json()["detail"] == "An evaluation artifact is malformed."


def test_dashboard_artifacts_do_not_break_retrieval_summary(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "eval_results_path", tmp_path)
    (tmp_path / "dashboard.json").write_text("[]")
    (tmp_path / "grok-support.json").write_text('{"cases":[]}')
    client = TestClient(app)
    response = client.get("/v1/evaluations/latest")
    assert response.status_code == 200
    assert response.json()["runs"] == []
    (tmp_path / "unrecognized.json").write_text("[]")
    assert client.get("/v1/evaluations/latest").status_code == 500
