from __future__ import annotations

import json
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from atlas.config import get_settings
from atlas.generation.grounded import GenerationError
from atlas.providers.embeddings import EmbeddingUnavailableError
from atlas.support.agent import SupportRequest, run_support
from atlas.support.evaluation import evaluate_support, extractive_summary
from atlas.support.knowledge import load_policies
from atlas.support.store import SupportStore


def require_local_support(request: Request):
    settings = get_settings()
    local = {"localhost", "127.0.0.1", "::1"}
    origin = request.headers.get("origin")
    if not (
        settings.environment == "development" and request.client
        and request.client.host in local and request.url.hostname in local
        and (origin is None or (origin in settings.api_cors_origins
                                and urlparse(origin).hostname in local))
    ):
        raise HTTPException(403, "Customer support data is available in the local demo only.")


router = APIRouter(prefix="/v1/support", dependencies=[Depends(require_local_support)])


def support_store():
    settings = get_settings()
    return SupportStore(settings.support_db_path, settings.support_seed_path)


def historical_records() -> list:
    path = get_settings().support_history_path
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]


@router.get("/workspace")
def workspace():
    settings = get_settings()
    records = historical_records()
    # Held-out conversation text and reference summaries never leave the evaluation
    # boundary through the case browser or agent API.
    cases = [r for r in records if r["split"] == "train"]
    return {
        **support_store().snapshot(), "policies": load_policies(settings.support_policies_path),
        "historical_cases": cases,
        "dataset": {
            "name": "TweetSumm", "source": "https://github.com/guyfe/Tweetsumm",
            "imported": len(records), "train": len(cases),
            "validation": sum(r["split"] == "validation" for r in records),
            "test": sum(r["split"] == "test" for r in records),
            "status": "imported" if records else "not_imported",
        },
        "agent_available": settings.generation_provider == "gemini" and bool(
            settings.gemini_api_key.get_secret_value().strip()),
        "agent_provider": "gemini" if settings.generation_provider == "gemini" else None,
    }


@router.post("/run")
def run(request: SupportRequest):
    try:
        return run_support(request, get_settings(), support_store())
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except GenerationError as exc:
        raise HTTPException(exc.status_code, str(exc)) from exc
    except EmbeddingUnavailableError as exc:
        raise HTTPException(503, str(exc)) from exc


@router.get("/cases")
def list_cases(customer_id: str):
    return {"cases": support_store().cases(customer_id)}


@router.get("/cases/{case_id}")
def get_case(case_id: str, customer_id: str):
    try:
        return support_store().case(case_id, customer_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc


class ConfirmRequest(BaseModel):
    customer_id: str = Field(pattern=r"^CUS-[0-9]{4}$")


@router.post("/returns/{ticket_id}/confirm")
def confirm_return(ticket_id: str, request: ConfirmRequest):
    try:
        return support_store().confirm_return(ticket_id, request.customer_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.get("/evaluation")
def support_evaluation():
    # Reports are actual saved measurements, never invented dashboard percentages.
    path = get_settings().support_db_path.parent / "evaluation.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {
        "status": "not_run", "cases": [], "message": "Support evaluation has not run yet.",
    }


@router.post("/evaluation/run")
def run_evaluation():
    return evaluate_support(get_settings())


@router.post("/historical/{case_id}/summarize")
def summarize_historical(case_id: str):
    record = next((r for r in historical_records()
                   if r["id"] == case_id and r["split"] == "train"), None)
    if record is None:
        raise HTTPException(404, "Development case not found.")
    return {"summary": extractive_summary(record), "method": "extractive_baseline"}
