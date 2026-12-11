# Atlas Roadmap

## Milestone 1: measurable offline baseline

- Generate six fictional company PDFs, including a superseded policy
- Extract page text and stable chunks
- Search with a lexical baseline
- Evaluate retrieval on 20 gold questions
- Expose health and search endpoints
- Validate citation IDs

## Milestone 2: semantic retrieval

- [x] Add PostgreSQL document and chunk persistence
- [x] Generate deterministic embeddings through a provider interface
- [x] Add pgvector HNSW retrieval
- [x] Record embedding model and content hashes
- [x] Compare hybrid retrieval with the lexical baseline
- [x] Add a local trained semantic embedding provider and paraphrase retrieval evaluation
- [ ] Add semantic evidence selection for extractive answers

## Milestone 3: production RAG

- [x] Add PostgreSQL full-text search
- [x] Fuse dense and lexical rankings
- [ ] Add candidate reranking
- [x] Generate structured grounded answers
- [x] Add grounded refusal state
- [ ] Add conflict detection
- [x] Add credentialed OpenAI and native Gemini synthesis providers
- [ ] Trace retrieval, reranking, generation, and validation

## Milestone 4: enterprise controls

- [x] Add login and authoritative group membership (hosted sign-in still needs verification)
- [x] Enforce database-level ACL filters
- [x] Add active/superseded document-version handling
- [x] Add deletion propagation for the file-backed corpus and saved answers
- [x] Add admin ingestion status and document audit events
- [x] Add prompt-injection and data-leakage regression tests

## Milestone 5: deployment and portfolio proof

- [x] Add a polished chat and source-viewer UI
- [x] Add document and evaluation views
- [x] Add per-answer request and latency metadata
- [ ] Add durable operational dashboards
- [x] Add concurrent API load smoke and failure-path tests
- [ ] Add sustained soak and dependency-chaos testing
- [ ] Deploy a read-only synthetic demo
- [ ] Deploy the private FastAPI/PostgreSQL backend
- [ ] Publish measured ablations and failure analysis

## Customer support and portfolio release

- [x] Add scoped operational tools, return drafts, and specialist handoffs
- [x] Persist multi-turn cases and idempotent completed-request replay
- [x] Add cited Gemini policy answers and an explicit offline workflow
- [x] Add a versioned 14-scenario live/offline benchmark and retain failures
- [x] Fix retrying a failed tool after satisfying its prerequisite
- [x] Add a synthetic recorded portfolio preview and case study
- [x] Prepare CI checks and an allowlisted source release
- [ ] Complete a provider-stable live benchmark and independent semantic grading
- [ ] Add a reliable unsupported-question gate for the offline workflow
- [ ] Publish the hosted preview after source-destination approval


## Connected support operations (November 12, 2026)

- [x] Share storefront sessions, orders and tickets with the hosted staff workspace
- [x] Add enforced agent assignment and administrator reassignment
- [x] Record staff reply identity, internal notes and activity events
- [x] Add queue search, tags, priorities, pagination and opt-in notifications
- [x] Add customer-confirmed return drafts linked to actual demo orders
- [x] Add private customer recovery codes and answer/resolution ratings
- [x] Add administrator workload, response/resolution and quality reports
- [x] Persist scoped knowledge chats with bounded follow-up context
- [x] Add PDF replacement, permission changes, deletion and saved-answer invalidation
- [x] Add signed staff identity at the private knowledge gateway
- [x] Configure and validate the hosted Supabase backend secret
- [ ] Complete administrator email verification and live SMTP/auth checks
- [ ] Host the private Python knowledge service with durable storage

The original enterprise milestones above record the wider production roadmap.
Shared document lifecycle is implemented for file-backed retrieval; PostgreSQL
lifecycle integration remains separate. See `support-operations.md` and
`knowledge-workspace.md` for exact verification and deployment boundaries.

## Employee agent implementation

The single-agent employee roadmap now has a bounded Gemini/OpenAI planner, four
server-scoped employee tools, a separate leave confirmation endpoint, cited chat UI,
durable SQL records/traces, replay/concurrency checks and isolated evaluations.
See [employee agent setup and boundaries](employee-agent.md). Hosted authentication,
email delivery, production PostgreSQL and the live end-to-end deployment require
service-specific configuration and verification; this is not a production-readiness claim.
