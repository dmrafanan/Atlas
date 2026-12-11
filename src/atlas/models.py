from __future__ import annotations

from datetime import date, datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field


class DocumentMetadata(BaseModel):
    document_id: str
    title: str
    version: str
    effective_date: date
    status: Literal["active", "superseded"]
    allowed_groups: List[str]
    source_path: str


class PageText(BaseModel):
    page_number: int = Field(ge=1)
    text: str


class Chunk(BaseModel):
    chunk_id: str
    document_id: str
    title: str
    version: str
    effective_date: date
    status: Literal["active", "superseded"]
    page_number: int = Field(ge=1)
    chunk_index: int = Field(ge=1)
    text: str
    allowed_groups: List[str]
    source_path: str


class SearchResult(BaseModel):
    chunk: Chunk
    score: float
    rank: int = Field(ge=1)
    retrieval_methods: List[str] = Field(default_factory=list)
    component_scores: Dict[str, float] = Field(default_factory=dict)


class Citation(BaseModel):
    chunk_id: str
    quote: Optional[str] = None


class GroundedAnswer(BaseModel):
    state: Literal[
        "answered",
        "insufficient_evidence",
        "conflicting_sources",
        "clarification_required",
    ]
    answer: str
    citations: List[Citation] = Field(default_factory=list)


class SearchRequest(BaseModel):
    query: str = Field(min_length=2, max_length=1000)
    user_groups: List[str] = Field(default_factory=lambda: ["employees"])
    top_k: int = Field(default=5, ge=1, le=20)
    include_superseded: bool = False


class SearchResultView(BaseModel):
    rank: int
    score: float
    chunk_id: str
    document_id: str
    title: str
    version: str
    page_number: int
    text: str
    retrieval_methods: List[str] = Field(default_factory=list)
    component_scores: Dict[str, float] = Field(default_factory=dict)


class SearchResponse(BaseModel):
    query: str
    pipeline: str
    results: List[SearchResultView]


class AnswerRequest(BaseModel):
    query: str = Field(min_length=2, max_length=1000)
    user_groups: List[str] = Field(default_factory=lambda: ["employees"])
    top_k: int = Field(default=5, ge=1, le=10)
    conversation_id: Optional[str] = Field(default=None, max_length=80)
    request_id: Optional[str] = Field(default=None, min_length=8, max_length=80)


class AnswerSource(BaseModel):
    chunk_id: str
    document_id: str
    title: str
    version: str
    page_number: int
    quote: str


class CitationValidationResult(BaseModel):
    valid: bool
    errors: List[str] = Field(default_factory=list)


class AnswerMetadata(BaseModel):
    request_id: str
    retrieved_count: int = Field(ge=0)
    top_k: int = Field(ge=1)
    latency_ms: float = Field(ge=0)
    completed_at: datetime


class AnswerResponse(BaseModel):
    query: str
    state: Literal[
        "answered",
        "insufficient_evidence",
        "conflicting_sources",
        "clarification_required",
    ]
    answer: str
    citations: List[Citation]
    sources: List[AnswerSource]
    retrieval_pipeline: str
    generation_provider: str
    citation_validation: CitationValidationResult
    metadata: AnswerMetadata


class HealthResponse(BaseModel):
    status: Literal["ok"]
    service: str
    version: str
    corpus_ready: bool
    chunks_path: str
    retrieval_mode: str
    embedding_provider: str
    embedding_model: str
    embedding_dimensions: int
    generation_provider: str
    pdf_import_enabled: bool = False


class DocumentSummary(BaseModel):
    document_id: str
    title: str
    version: str
    effective_date: date
    status: Literal["active", "superseded"]
    page_count: int = Field(ge=1)
    chunk_count: int = Field(ge=1)
    allowed_groups: List[str]
    source_path: str


class DocumentListResponse(BaseModel):
    source: Literal["local_chunks", "postgres"]
    total_documents: int = Field(ge=0)
    total_chunks: int = Field(ge=0)
    documents: List[DocumentSummary]


class DocumentImportResponse(BaseModel):
    document: DocumentSummary
    already_imported: bool


class EvaluationRunSummary(BaseModel):
    name: str
    kind: Literal["retrieval", "answer"]
    pipeline: str
    created_at: datetime
    case_count: int = Field(ge=0)
    scored_retrieval_case_count: Optional[int] = Field(default=None, ge=0)
    metrics: Dict[str, float]


class LoadSmokeSummary(BaseModel):
    created_at: datetime
    target: str
    requests: int = Field(ge=1)
    concurrency: int = Field(ge=1)
    success_count: int = Field(ge=0)
    failure_count: int = Field(ge=0)
    success_rate: float = Field(ge=0, le=1)
    throughput_requests_per_second: float = Field(ge=0)
    latency_p50_ms: float = Field(ge=0)
    latency_p95_ms: float = Field(ge=0)
    latency_max_ms: float = Field(ge=0)


class EvaluationSummaryResponse(BaseModel):
    dataset: str
    dataset_case_count: int = Field(ge=0)
    runs: List[EvaluationRunSummary]
    load_smoke: Optional[LoadSmokeSummary] = None


class EvaluationCase(BaseModel):
    id: str
    question: str
    expected_answer: Optional[str] = None
    relevant_documents: List[str] = Field(default_factory=list)
    relevant_pages: List[int] = Field(default_factory=list)
    user_groups: List[str] = Field(default_factory=lambda: ["employees"])
    should_refuse: bool
    category: str
    difficulty: Literal["easy", "medium", "hard"]
