# Atlas Architecture

## Working local path

The default path runs semantic inference locally:

```text
Synthetic Markdown policies
        |
        v
Styled, page-controlled PDFs
        |
        v
PDF extraction -> page-aware chunks -> chunks.jsonl
        |
        v
BM25 lexical retriever + trained semantic dense retriever
        |
        v
Reciprocal-rank fusion
        |
        +------> CLI search and answer
        +------> FastAPI /v1/search and /v1/answer
        +------> retrieval and answer evaluation
```

This path works without an API key. `SentenceTransformerEmbeddingProvider` uses
the pretrained `sentence-transformers/all-MiniLM-L6-v2` model on CPU to produce
384-dimensional normalized vectors. Long texts use token windows and weighted
mean pooling; the full model/pooling identifier is stored with PostgreSQL vectors.
The model and bounded text-vector cache are reused across requests. There is no
persisted vector index in local mode; a new process encodes its corpus again.

`HashingEmbeddingProvider` remains selectable for the deterministic baseline. It
uses word features and does not provide learned semantic matching.

## Working application path

```text
Role selector
  -> authorized group claims
  -> FastAPI /v1/answer when available
  -> hybrid retrieval and evidence gate
  -> grounded extractive answer
  -> server-side citation validation
  -> answer, exact quote, PDF page link, and trace metadata
```

The public portfolio interface includes chat, source evidence, document
inventory, and evaluation views. When a private FastAPI deployment is not
configured, it uses a small deterministic in-browser retriever over the same
fictional corpus. That fallback is explicitly identified as
`embedded_hybrid_demo`; it is not presented as a hosted production backend.

## Working PostgreSQL path

```text
Page-aware chunks
  -> 384-dimensional semantic embeddings (256 for the hashing baseline)
  -> PostgreSQL documents and ACL arrays
  -> PostgreSQL generated tsvector + GIN index
  -> pgvector vector column + HNSW cosine index
  -> database-filtered keyword and vector candidates
  -> reciprocal-rank fusion
  -> extractive grounded answer
  -> citation and authorization validation
```

Indexing a complete corpus can transactionally resize an existing vector column
and rebuild HNSW; incomplete dimension-changing reindexes are rejected. Dense
queries filter by the exact embedding identity as well as groups and status.

Semantic retrieval does not replace the extractive generator's lexical evidence
gate. Pure paraphrase matches may be returned by `/v1/search` while `/v1/answer`
refuses; semantic answer selection or LLM synthesis is a separate milestone.

## Target RAG path

```text
User query
  -> authenticate user and resolve groups
  -> analyze query and metadata constraints
  -> filter by tenant and document ACL
  -> dense retrieval + full-text retrieval
  -> reciprocal-rank fusion
  -> rerank candidates
  -> build bounded evidence context
  -> generate structured answer and citation IDs
  -> validate citation IDs and permissions
  -> stream answer and source metadata
  -> record trace, feedback, latency, tokens, and cost
```

## Core boundaries

- `ingestion`: extracts and chunks source documents.
- `retrieval`: ranks accessible chunks and evaluates ranking quality.
- `generation`: owns grounded-answer and citation validation contracts.
- `api`: exposes application behavior without containing RAG business logic.
- `evals`: contains versioned gold cases and immutable result snapshots.
- `apps/web`: exposes the role-aware product interface and read-only hosted demo.

## Persistence

PostgreSQL currently holds documents, versions, chunks, embeddings, and ACL
metadata. pgvector provides the HNSW vector index; PostgreSQL full-text search
provides the lexical side of hybrid retrieval. Conversations, feedback, and
evaluation-run records remain planned.

Answer responses currently include request IDs, evidence counts, top-k, measured
service latency, completion timestamps, pipeline/provider names, and citation
validation state. Durable trace and feedback storage remains planned.

## Authorization rule

Every chunk carries `allowed_groups`. A search request supplies the caller's
groups. A chunk is eligible only when the two sets intersect. Production
implementations must enforce the same rule in the database query so inaccessible
text is never returned to application or model memory.

## Authenticated employee agent

`/knowledge` → Employee agent sends same-origin requests to `/api/knowledge/v1/agent`.
The Worker revalidates the Supabase session and active D1 membership and signs a
short-lived identity. FastAPI resolves an active employee record and runs a bounded
single-agent planner over four fixed tools. Document search reuses the RAG service;
leave balances, calendar checks, drafts and confirmations use private SQL tables.
The model can prepare a draft; a separate user confirmation endpoint creates a
pending request under a per-employee transaction lock. The service is scoped to one
organization per deployment/database. See [employee agent](employee-agent.md).
