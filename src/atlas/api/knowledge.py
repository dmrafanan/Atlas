from __future__ import annotations

from typing import List

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from atlas.config import get_settings
from atlas.ingestion.lifecycle import change_document
from atlas.ingestion.pipeline import load_chunks
from atlas.security.identity import groups_for, require_admin
from atlas.storage.conversations import Conversations

router = APIRouter(prefix="/v1")


def owner(request: Request) -> str:
    principal = getattr(request.state, "principal", None)
    if principal:
        return principal.user_id
    from atlas.api.main import require_local_documents

    require_local_documents(request)
    return "local:" + request.state.local_owner


def store() -> Conversations:
    return Conversations(get_settings().knowledge_db_path)


def refresh_saved(result, groups, settings=None):
    """Recheck saved evidence even after an out-of-band corpus/permission change."""
    settings = settings or get_settings()
    if settings.retrieval_mode == "local_hybrid":
        chunks = load_chunks(settings.chunks_path) if settings.chunks_path.exists() else []
        allowed = {
            c.chunk_id: c
            for c in chunks
            if c.status == "active" and set(c.allowed_groups).intersection(groups)
        }
        valid = all(
            s["chunk_id"] in allowed and s["quote"] in " ".join(allowed[s["chunk_id"]].text.split())
            for s in result.get("sources", [])
        )
    else:
        from atlas.storage.postgres import PostgresKnowledgeStore

        valid = PostgresKnowledgeStore(
            settings.database_url,
            settings.embedding_dimensions,
        ).sources_are_current(result.get("sources", []), groups)
    if not valid:
        result = {
            **result,
            "answer": "The sources for this answer changed. Please ask again.",
            "sources": [],
            "citations": [],
            "state": "insufficient_evidence",
        }
    return result


class NewChat(BaseModel):
    title: str = Field(default="New conversation", min_length=1, max_length=100)
    user_groups: List[str] = Field(default_factory=lambda: ["employees"])


@router.get("/chats")
def list_chats(request: Request):
    return {
        "chats": store().list(
            owner(request),
            groups_for(
                request,
                request.query_params.getlist("user_groups") or ["employees"],
            ),
        )
    }


@router.post("/chats")
def create_chat(payload: NewChat, request: Request):
    return store().create(owner(request), groups_for(request, payload.user_groups), payload.title)


@router.get("/chats/{chat_id}")
def get_chat(chat_id: str, request: Request):
    groups = groups_for(
        request,
        request.query_params.getlist("user_groups") or ["employees"],
    )
    chat = store().get(chat_id, owner(request), groups)
    for turn in chat["turns"]:
        if turn["result"]:
            turn["result"] = refresh_saved(turn["result"], groups)
    return chat


@router.delete("/chats/{chat_id}")
def delete_chat(chat_id: str, request: Request):
    store().delete(
        chat_id,
        owner(request),
        groups_for(
            request,
            request.query_params.getlist("user_groups") or ["employees"],
        ),
    )
    return {"deleted": True}


class Permissions(BaseModel):
    groups: List[str] = Field(min_length=1, max_length=20)


def manage(request: Request):
    require_admin(request)
    from atlas.api.main import require_local_documents

    require_local_documents(request)


@router.post("/documents/{document_id}/permissions")
def permissions(document_id: str, payload: Permissions, request: Request):
    manage(request)
    if any(
        not g or len(g) > 50 or not g.replace("-", "").replace("_", "").isalnum()
        for g in payload.groups
    ):
        raise HTTPException(422, "Use short alphanumeric group names with hyphens or underscores.")
    settings = get_settings()
    try:
        change_document(
            settings.chunks_path,
            settings.pdf_upload_dir,
            document_id,
            groups=sorted(set(payload.groups)),
        )
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    store().document_changed(owner(request), "permissions", document_id)
    return {"updated": True}


@router.delete("/documents/{document_id}")
def delete_document(document_id: str, request: Request):
    manage(request)
    settings = get_settings()
    try:
        change_document(settings.chunks_path, settings.pdf_upload_dir, document_id, delete=True)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    store().document_changed(owner(request), "delete", document_id)
    return {"deleted": True}


@router.post("/documents/{document_id}/replace")
async def replace_document(document_id: str, request: Request, filename: str = "replacement.pdf"):
    manage(request)
    settings = get_settings()
    if not filename.lower().endswith(".pdf") or len(filename) > 255:
        raise HTTPException(422, "Choose a PDF file.")
    if request.headers.get("content-type", "").split(";")[0] != "application/pdf":
        raise HTTPException(415, "Send the PDF as application/pdf.")
    content = bytearray()
    async for part in request.stream():
        if len(content) + len(part) > settings.pdf_max_upload_bytes:
            raise HTTPException(413, "This PDF exceeds the upload size limit.")
        content.extend(part)
    try:
        from starlette.concurrency import run_in_threadpool

        await run_in_threadpool(
            change_document,
            settings.chunks_path,
            settings.pdf_upload_dir,
            document_id,
            content=bytes(content),
            filename=filename,
            max_pages=settings.pdf_max_pages,
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    store().document_changed(owner(request), "replace", document_id)
    return {"replaced": True}


@router.get("/knowledge/audit")
def audit(request: Request):
    manage(request)
    with store().connection() as db:
        return {
            "events": [
                dict(r)
                for r in db.execute(
                    "SELECT * FROM knowledge_audit ORDER BY created_at DESC LIMIT 100",
                )
            ]
        }
