from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import select

from atlas.config import get_settings
from atlas.employee.agent import refresh_result, run_agent
from atlas.employee.models import AgentRequest, Approval
from atlas.employee.store import get_store
from atlas.generation.grounded import GenerationError
from atlas.providers.embeddings import EmbeddingUnavailableError
from atlas.security.identity import Principal
from atlas.storage.conversations import Conversations

router = APIRouter(prefix="/v1/agent", tags=["employee agent"])


def context(request: Request):
    principal = getattr(request.state, "principal", None)
    if not isinstance(principal, Principal) or "employees" not in principal.groups:
        raise HTTPException(401, "Sign in with a provisioned employee account.")
    settings = get_settings()
    store = get_store(settings.employee_database_url)
    return principal, settings, store


@router.post("")
def agent(payload: AgentRequest, request: Request):
    principal, settings, store = context(request)
    try:
        return run_agent(payload, principal, settings, store)
    except GenerationError as exc:
        raise HTTPException(exc.status_code, str(exc)) from exc
    except (FileNotFoundError, EmbeddingUnavailableError) as exc:
        raise HTTPException(
            503, "Employee documents or the embedding service are unavailable."
        ) from exc


@router.post("/approvals/{draft_id}")
def approval(draft_id: str, payload: Approval, request: Request):
    principal, settings, store = context(request)
    return store.approve(
        principal.user_id,
        Conversations.scope(principal.groups),
        draft_id,
        payload.decision,
        principal.groups,
        settings,
    )


@router.get("/chats/{chat_id}")
def history(chat_id: str, request: Request):
    import json

    principal, settings, store = context(request)
    scope = Conversations.scope(principal.groups)
    with store.transaction() as db:
        store.employee(db, principal.user_id)
        rows = (
            db.execute(
                select(store.turns)
                .where(
                    store.turns.c.owner == principal.user_id,
                    store.turns.c.scope == scope,
                    store.turns.c.chat == chat_id,
                    store.turns.c.state == "done",
                )
                .order_by(store.turns.c.updated)
                .limit(100)
            )
            .mappings()
            .all()
        )
    if not rows:
        raise HTTPException(404, "Agent conversation not found.")
    return {
        "conversation_id": chat_id,
        "turns": [
            {
                "query": json.loads(r["input"])["query"],
                "result": refresh_result(
                    json.loads(r["result"]),
                    principal.groups,
                    store,
                    principal.user_id,
                    scope,
                    settings,
                ),
            }
            for r in rows
        ],
    }
