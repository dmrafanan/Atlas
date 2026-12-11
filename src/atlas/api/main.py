from __future__ import annotations

import json
import re
import secrets
from pathlib import Path
from typing import Annotated, Optional
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from starlette.concurrency import run_in_threadpool

from atlas import __version__
from atlas.api.knowledge import owner as chat_owner
from atlas.api.knowledge import refresh_saved
from atlas.api.knowledge import router as knowledge_router
from atlas.api.knowledge import store as chat_store
from atlas.catalog import load_evaluation_summary, summarize_documents
from atlas.config import get_settings
from atlas.employee.api import router as employee_router
from atlas.generation.grounded import GenerationError
from atlas.ingestion.imports import import_pdf
from atlas.ingestion.pipeline import load_chunks
from atlas.models import (
    AnswerRequest,
    AnswerResponse,
    DocumentImportResponse,
    DocumentListResponse,
    EvaluationSummaryResponse,
    HealthResponse,
    SearchRequest,
    SearchResponse,
    SearchResultView,
)
from atlas.providers.embeddings import EmbeddingUnavailableError
from atlas.security.identity import groups_for, require_admin, verify_identity
from atlas.service import CitationValidationError, build_rag_service
from atlas.storage.postgres import PostgresKnowledgeStore
from atlas.support.api import router as support_router

settings = get_settings()
app = FastAPI(
    title="Atlas Knowledge Assistant API",
    description="Semantic and keyword retrieval for the Atlas enterprise RAG project.",
    version=__version__,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.api_cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)
app.include_router(support_router)
app.include_router(knowledge_router)
app.include_router(employee_router)


@app.middleware("http")
async def knowledge_identity(request: Request, call_next):
    secret = settings.knowledge_secret.get_secret_value()
    private = bool(secret) or settings.environment == "production"
    if (
        (request.url.path.startswith("/v1/") and not request.url.path.startswith("/v1/support/"))
        or (request.url.path == "/health" and request.headers.get("authorization"))
    ) and request.method != "OPTIONS":
        if private:
            if len(secret) < 32:
                return JSONResponse(
                    {"detail": "Private knowledge authentication is not configured."},
                    status_code=403,
                )
            try:
                request.state.principal = verify_identity(
                    request.headers.get("authorization", "").removeprefix("Bearer "),
                    secret,
                )
            except HTTPException as exc:
                return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
    token = request.cookies.get("atlas_local_chat", "")
    if not re.fullmatch(r"[a-f0-9]{64}", token):
        token = secrets.token_hex(32)
    request.state.local_owner = token
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    if not private and local_documents_enabled(request):
        response.set_cookie(
            "atlas_local_chat",
            token,
            httponly=True,
            samesite="lax",
            secure=request.url.scheme == "https",
            max_age=30 * 86400,
        )
    return response


def ensure_corpus_ready(chunks_path: Path) -> None:
    if settings.retrieval_mode == "local_hybrid" and not chunks_path.exists():
        raise FileNotFoundError(chunks_path)


@app.get("/health", response_model=HealthResponse)
def health(request: Request) -> HealthResponse:
    return HealthResponse(
        status="ok",
        service="atlas-api",
        version=__version__,
        corpus_ready=settings.chunks_path.exists(),
        chunks_path=str(settings.chunks_path),
        retrieval_mode=settings.retrieval_mode,
        embedding_provider=settings.embedding_provider,
        embedding_model=settings.embedding_model,
        embedding_dimensions=settings.embedding_dimensions,
        generation_provider=settings.generation_provider,
        pdf_import_enabled=local_documents_enabled(request),
    )


def local_documents_enabled(request: Request) -> bool:
    principal = getattr(request.state, "principal", None)
    if principal:
        return principal.admin and settings.retrieval_mode == "local_hybrid"
    local_hosts = {"127.0.0.1", "::1", "localhost"}
    origin = request.headers.get("origin")
    return (
        settings.environment == "development"
        and settings.retrieval_mode == "local_hybrid"
        and request.client is not None
        and request.client.host in local_hosts
        and request.url.hostname in local_hosts
        and (
            origin is None
            or (origin in settings.api_cors_origins and urlparse(origin).hostname in local_hosts)
        )
    )


def require_local_documents(request: Request) -> None:
    if not local_documents_enabled(request):
        raise HTTPException(
            status_code=403,
            detail="PDF import and source files are available only in the local development app.",
        )


@app.post("/v1/documents/import", response_model=DocumentImportResponse)
async def upload_document(
    request: Request,
    filename: str = Query(min_length=1, max_length=255),
) -> DocumentImportResponse:
    require_local_documents(request)
    if Path(filename).suffix.lower() != ".pdf":
        raise HTTPException(status_code=422, detail="Choose a PDF file.")
    if request.headers.get("content-type", "").split(";")[0].lower() != "application/pdf":
        raise HTTPException(status_code=415, detail="Send the PDF as application/pdf.")
    content = bytearray()
    async for part in request.stream():
        if len(content) + len(part) > settings.pdf_max_upload_bytes:
            raise HTTPException(status_code=413, detail="This PDF exceeds the upload size limit.")
        content.extend(part)
    if not content:
        raise HTTPException(status_code=422, detail="This PDF is empty.")
    try:
        chunks, already_imported = await run_in_threadpool(
            import_pdf,
            bytes(content),
            filename,
            settings.chunks_path,
            settings.pdf_upload_dir,
            settings.pdf_max_pages,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return DocumentImportResponse(
        document=summarize_documents(chunks, chunks[0].allowed_groups, True)[0],
        already_imported=already_imported,
    )


@app.get("/v1/documents/{document_id}/file")
def document_file(
    document_id: str,
    request: Request,
    user_groups: Annotated[Optional[list[str]], Query()] = None,
) -> FileResponse:
    if not getattr(request.state, "principal", None):
        require_local_documents(request)
    try:
        chunks = load_chunks(settings.chunks_path)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="PDF not found.") from exc
    groups = set(user_groups or ["employees"])
    groups = set(groups_for(request, list(groups)))
    chunk = next(
        (
            c
            for c in chunks
            if c.document_id == document_id
            and (groups.intersection(c.allowed_groups) and c.status != "superseded")
        ),
        None,
    )
    if chunk is None or not Path(chunk.source_path).is_file():
        raise HTTPException(status_code=404, detail="PDF not found.")
    return FileResponse(
        chunk.source_path,
        media_type="application/pdf",
        filename=f"{document_id}.pdf",
        content_disposition_type="inline",
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


@app.get("/v1/documents", response_model=DocumentListResponse)
def list_documents(
    request: Request,
    user_groups: Annotated[Optional[list[str]], Query()] = None,
    include_superseded: bool = False,
) -> DocumentListResponse:
    resolved_groups = groups_for(request, user_groups or ["employees"])
    try:
        ensure_corpus_ready(settings.chunks_path)
        if settings.retrieval_mode == "postgres_hybrid":
            store = PostgresKnowledgeStore(
                settings.database_url,
                embedding_dimensions=settings.embedding_dimensions,
            )
            documents = store.list_documents(resolved_groups, include_superseded)
            source = "postgres"
        else:
            chunks = load_chunks(settings.chunks_path)
            documents = summarize_documents(
                chunks,
                resolved_groups,
                include_superseded=include_superseded,
            )
            source = "local_chunks"
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Corpus is not ready. Run `make corpus` and `make ingest`.",
        ) from exc

    return DocumentListResponse(
        source=source,
        total_documents=len(documents),
        total_chunks=sum(document.chunk_count for document in documents),
        documents=documents,
    )


@app.get("/v1/evaluations/latest", response_model=EvaluationSummaryResponse)
def latest_evaluations(request: Request) -> EvaluationSummaryResponse:
    require_admin(request)
    try:
        return load_evaluation_summary(
            settings.eval_dataset_path,
            settings.eval_results_path,
            settings.load_smoke_path,
        )
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Evaluation artifacts are not ready. Run the evaluation commands.",
        ) from exc
    except (KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=500,
            detail="An evaluation artifact is malformed.",
        ) from exc


@app.post("/v1/search", response_model=SearchResponse)
def search(payload: SearchRequest, request: Request) -> SearchResponse:
    payload = payload.model_copy(update={"user_groups": groups_for(request, payload.user_groups)})
    try:
        ensure_corpus_ready(settings.chunks_path)
        service = build_rag_service(settings)
        results = service.retriever.search(
            payload.query,
            payload.user_groups,
            top_k=payload.top_k,
            include_superseded=payload.include_superseded,
        )
    except EmbeddingUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Corpus is not ready. Run `make corpus` and `make ingest`.",
        ) from exc

    return SearchResponse(
        query=payload.query,
        pipeline=service.retriever.pipeline_name,
        results=[
            SearchResultView(
                rank=result.rank,
                score=result.score,
                chunk_id=result.chunk.chunk_id,
                document_id=result.chunk.document_id,
                title=result.chunk.title,
                version=result.chunk.version,
                page_number=result.chunk.page_number,
                text=result.chunk.text,
                retrieval_methods=result.retrieval_methods,
                component_scores=result.component_scores,
            )
            for result in results
        ],
    )


@app.post("/v1/answer", response_model=AnswerResponse)
def answer(payload: AnswerRequest, request: Request) -> AnswerResponse:
    groups = groups_for(request, payload.user_groups)
    previous = ""
    if payload.conversation_id:
        if not payload.request_id:
            raise HTTPException(422, "Saved answers require a stable request reference.")
        cached, previous = chat_store().begin(
            payload.conversation_id, chat_owner(request), groups, payload.request_id, payload.query
        )
        if cached:
            return AnswerResponse.model_validate(refresh_saved(cached, groups))
    try:
        ensure_corpus_ready(settings.chunks_path)
        service = build_rag_service(settings)
        query = payload.query
        if previous and re.search(
            r"\b(it|its|they|them|that|those|this|what about|and for)\b", query, re.IGNORECASE
        ):
            query = f"{previous[:1000]}\nFollow-up question: {query}"
        result = service.ask(query, groups, top_k=payload.top_k)
        result.query = payload.query
        if settings.retrieval_mode == "local_hybrid":
            current = {
                c.chunk_id: c
                for c in load_chunks(settings.chunks_path)
                if set(c.allowed_groups).intersection(groups) and c.status == "active"
            }
            if any(
                s.chunk_id not in current
                or s.quote not in " ".join(current[s.chunk_id].text.split())
                for s in result.sources
            ):
                raise HTTPException(409, "The evidence changed while answering. Ask again.")
        if payload.conversation_id:
            chat_store().finish(
                payload.conversation_id, payload.request_id, result.model_dump(mode="json")
            )
        return result
    except EmbeddingUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail="Corpus is not ready. Run `make corpus` and `make ingest`.",
        ) from exc
    except GenerationError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except CitationValidationError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Generated citations failed validation: {exc}",
        ) from exc
    finally:
        if payload.conversation_id:
            # Successful turns stay complete; failed/abandoned calls can be retried.
            with chat_store().connection() as db:
                db.execute(
                    "UPDATE turns SET state='failed' WHERE chat_id=? AND request_id=? "
                    "AND state='running'",
                    (payload.conversation_id, payload.request_id),
                )
