# Atlas Customer Services

**Portfolio release:** [case study](portfolio/CASE-STUDY.md) · [release guide](portfolio/README.md) · [project-card copy](portfolio/PORTFOLIO-COPY.md).

The main `/` route now opens the Harbor Electronics storefront: product browsing,
a shopping bag, simulated checkout, source-based/optional Gemini chat, and a staff
inbox at `/inbox`. Setup and boundaries are documented in
[the storefront guide](apps/web/HARBOR-STOREFRONT.md). The portfolio replay remains
at `/portfolio`, and the existing connected staff workspace is at `/support`, with the original local benchmark lab at `/support/lab`. Live benchmark reports include
provider interruptions and are not presented as production accuracy claims.

Atlas also includes a local customer support workspace for the fictional **Harbor
Electronics** store. It combines the existing hybrid RAG engine with scoped order
lookup, return drafts, specialist tickets, historical case browsing, and evaluation.
The original enterprise knowledge assistant remains available at `/knowledge`.

Start the backend and web app using the quick-start commands below, then open
`http://localhost:3000/support/lab`. Select a scenario in **Support agent** and run it. A
configured Gemini provider dynamically selects each next tool; **Offline workflow**
is an explicitly labeled deterministic baseline. Saved conversations ask for
missing details and continue the same case after a reply. Responses combine
verified tool results with concise, cited policy answers and exact retrieved
passages. The offline workflow uses labeled extractive policy excerpts.

Three data boundaries are maintained:

- `data/support/policies.json`: fictional, versioned store policies indexed with
  Atlas's existing hybrid retriever. Enterprise documents and historical cases
  never enter this support policy corpus.
- `data/support/store.json`: linked synthetic customers and orders, seeded into
  an ignored local SQLite database. Cases, messages, cited answers, return drafts,
  and tickets persist there. Saved cases can be reopened after refreshing.
  Returns require a separate confirmation and remain pending human review.
- TweetSumm + the original Customer Support on Twitter CSV: real historical
  conversations, reconstructed locally into ignored files. Only the development
  split is browsable; validation and test records remain outside the app's case
  browser and all RAG indexes.

Import the historical dataset and run isolated baseline checks:

```bash
python scripts/import_support_history.py --download
python -m atlas.support.evaluate
```

The current upstream annotation files contain **1,099 records**: 879 development,
110 validation, and 110 test, although the paper describes 1,100 conversations.
The importer preserves the published splits, rejects incomplete joins or duplicate
conversation IDs, handles missing reference summaries, redacts common identifiers,
and records source hashes. Downloads are cached. To supply an existing original
CSV, run the download command with `--twcs /path/to/twcs.csv`.

The support workspace is deliberately local-only. Its customer picker supplies
demo context, not authentication; shared deployment needs authenticated staff
identity and server-enforced tenant/customer permissions. No emails, carrier
requests, refunds, or real commerce operations are performed. When using the
Gemini agent, the current synthetic customer request, bounded recent case messages,
case state, and tool results are sent to the configured provider. Current policy
passages also support a separate cited answer call. Historical dataset cases are
not sent to the model.

Dataset source and reuse conditions are recorded in
[the customer support guide](docs/customer-support.md). Raw conversation text is
not bundled in public web assets or source control. A public deployment of the
new support API is outside this local demo's scope.

## Connected support and knowledge features

The storefront, inbox and `/support` now share customer orders, conversations and
return/handoff tickets in D1. Staff can claim conversations, add internal notes,
set tags and priority, search and paginate the queue, and review customer-confirmed
return drafts. Verified handler IDs and activity events power the administrator-only
`/staff/analytics` report. Customers can rate answers/resolutions and use a private
recovery code to reopen their session on another device.

The knowledge assistant now saves chats, uses bounded follow-up context, and offers
PDF replacement, deletion and access-group management. A signed staff gateway
supports authoritative private-backend permissions. Hosted staff authentication is configured with a validated backend Supabase key.
Administrator email verification and live login/email checks remain pending. Hosted knowledge features require a separately deployed Python service.
See [support operations](docs/support-operations.md) and
[knowledge workspace](docs/knowledge-workspace.md) for behavior and setup boundaries.

## Original enterprise RAG

Atlas is a portfolio-grade enterprise RAG project focused on trustworthy
retrieval, exact citations, evaluation, permissions, and production engineering.

The repository currently implements a working provider-neutral RAG core:

- A six-document synthetic Northstar Technologies knowledge base
- Reproducible, page-controlled PDF generation
- Page-aware PDF extraction and chunking
- An offline BM25-style lexical baseline
- Local semantic embeddings using `sentence-transformers/all-MiniLM-L6-v2`
- Deterministic hashing embeddings retained as an offline comparison baseline
- Reciprocal-rank fusion across keyword and dense retrieval
- PostgreSQL full-text search and pgvector HNSW indexing
- Database-level group filtering before retrieval
- LLM synthesis over retrieved chunks with numbered, server-validated citations
- Offline extractive answers and explicit insufficient-evidence responses
- A versioned retrieval evaluation dataset
- Retrieval and answer/citation evaluation reports
- FastAPI health, search, and answer APIs
- Live document-catalog and evaluation-summary APIs
- A polished role-aware web app with chat, sources, documents, and evaluation views
- Public-demo fallback retrieval over the same fictional corpus
- Local PostgreSQL/pgvector and Redis service definitions

## Quick start

Python 3.10 or newer is recommended.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -e ".[dev,rag]"
make corpus
make ingest
make search QUERY="How many sick leave days do full-time employees receive?"
make ask QUERY="How many sick leave days do full-time employees receive?"
make eval
make api
```

Open `http://localhost:8000/docs` for the interactive API documentation.

The default backend now uses trained, 384-dimensional semantic embeddings plus
BM25 keyword search. The model runs locally on CPU without an API key. Its first
use downloads model files; subsequent runs reuse the Hugging Face cache. Set
`HF_HUB_OFFLINE=1` to use an already cached model without network checks.

In another terminal, start the portfolio interface:

```bash
cd apps/web
npm install
npm run dev
```

Open `http://localhost:3000`. The web app uses the FastAPI service when it is
reachable. Its hosted portfolio build falls back to a deterministic,
permission-aware browser retriever so the synthetic demo remains interactive
without exposing a private backend.

## Import your own PDFs

Start the local backend (`make api`) and web app (`make web-dev`), then open
**Documents → Upload PDF** at `http://localhost:3000`. Ordinary PDFs do not need
Atlas metadata. Each import is added to the existing knowledge base, appears in
the catalog, and becomes available to search and answers immediately. Re-uploading
the same file does not create duplicate chunks. Open the original PDF from a
document title or an answer's **Open cited PDF** link.

PDFs must contain selectable text. Blank separator pages are skipped while
citations retain the PDF's original page numbers. Image-only/scanned pages require
OCR first; Atlas rejects those files with an explanation rather than silently
indexing only part of a document. Unlock password-protected PDFs before importing.
The local uploader accepts one PDF at a time, up to 20 MB and 300 pages; limits
and the private storage directory are configurable in `.env.example`.

Ordinary PDFs use their PDF title (or filename), a stable content-based ID,
version `1.0`, and the import date in the catalog's date field. They are active
and accessible to the demo's `employees` group. Existing Atlas PDFs keep their
embedded titles, IDs, versions, dates, and permissions. Long pages are split into
overlapping passages without crossing page boundaries.

Source PDFs are saved under `data/uploads/`, never copied into the public web
assets. Import and source-file endpoints work only in development with local-file
retrieval, through a loopback connection and a localhost/loopback host. Browser
origins must also be allowed local origins. They are disabled in production and
PostgreSQL mode. These guards are for the local prototype; authoritative login
and group membership are still required for shared/private deployment. If Gemini
or OpenAI generation is enabled, asking a question sends the question and selected
document excerpts to that configured provider.

Folder ingestion also accepts ordinary PDFs, including `.PDF` filenames:

```bash
python -m atlas.cli ingest --input /path/to/pdfs --output /tmp/my-chunks.jsonl
python -m atlas.cli search "Your question" --chunks /tmp/my-chunks.jsonl
```

Use `--groups engineering` on `ingest` to set the default scope for ordinary PDFs.
Embedded Atlas permissions remain authoritative. Folder ingestion **rebuilds** the
selected output corpus; use a separate output file for a separate collection.
Running `make ingest` rebuilds the default corpus from `data/raw` and removes
uploaded documents from that corpus (the stored source PDFs remain on disk).
The web uploader always appends and preserves existing documents. After a folder
rebuild in PostgreSQL mode, run `make index` to update the database.

## Semantic retrieval

Both chunk titles/text and questions pass through the same trained model. Cosine
similarity finds related wording; reciprocal-rank fusion combines those results
with BM25 matches. For example, a question about **vacation** can retrieve a page
about **annual leave**. Permission and superseded-version filters still apply.

```bash
source .venv/bin/activate
make search QUERY="How much vacation can I take?"
```

The defaults, also listed in `.env.example`, are:

```dotenv
ATLAS_EMBEDDING_PROVIDER=sentence_transformers
ATLAS_EMBEDDING_MODEL=sentence-transformers/all-MiniLM-L6-v2
ATLAS_EMBEDDING_DIMENSIONS=384
```

Existing `.env` values or exported environment variables override these defaults.
If they still select hashing, update all three values above and restart the API.
`GET /health` reports the configured embedding provider, model, and dimensions.
Missing dependencies/model files return an explicit error; semantic mode never
silently substitutes hashing.

Long pages are encoded in token-sized windows, then averaged by window length
and normalized. This represents text beyond the model's context limit, though a
page containing several topics can still dilute a specific passage. The process
caches the model and up to 4,096 text vectors in memory; edits produce new vectors.
Local mode builds vectors from `chunks.jsonl` without a database. PostgreSQL mode
persists them with a model-and-pooling identifier and requires `make index` after
switching models.

The offline `extractive` generator uses a conservative lexical evidence gate and
can decline paraphrases that semantic retrieval finds. The `openai` generator
instead evaluates the retrieved evidence and synthesizes an answer, including
across multiple documents. It does not apply the extractive lexical gate.
Use CLI `search` or `POST /v1/search` to inspect retrieval independently of generation.
The browser's `embedded_hybrid_demo` mode remains word-based; the web app needs
a reachable FastAPI backend to use semantic retrieval and LLM generation.

To compare the original hashing baseline without changing `.env`:

```bash
ATLAS_EMBEDDING_PROVIDER=hashing ATLAS_EMBEDDING_MODEL=hashing-v1 \
ATLAS_EMBEDDING_DIMENSIONS=256 make search QUERY="How much vacation can I take?"
```

Model reference: [all-MiniLM-L6-v2 model card](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2).

## Useful commands

```bash
make corpus       # Generate the synthetic PDF corpus
make ingest       # Extract and chunk PDFs into data/processed/chunks.jsonl
make search       # Search with QUERY="..."
make ask          # Produce a grounded answer with validated citations
make eval         # Evaluate retrieval on golden_v1.jsonl
make eval-hybrid  # Evaluate the local hybrid retriever
make eval-answers # Evaluate answer state, refusal, citations, and token overlap
make test         # Run unit tests
make api          # Start the FastAPI development server
make services-up  # Start PostgreSQL/pgvector and Redis
make db-init      # Apply the idempotent knowledge schema
make index        # Index all extracted chunks in pgvector
make eval-postgres
make eval-answers-postgres
make web-lint      # Check the web app
make web-build     # Create the production web build
```

## API examples

```bash
curl http://localhost:8000/health

curl -X POST http://localhost:8000/v1/answer \
  -H "Content-Type: application/json" \
  -d '{
    "query": "Who approves a purchase over USD 10000?",
    "user_groups": ["employees"],
    "top_k": 5
  }'

curl "http://localhost:8000/v1/documents?user_groups=employees"
curl http://localhost:8000/v1/evaluations/latest
```

## PostgreSQL/pgvector mode

The default `local_hybrid` mode requires no database or API key. To run the same
pipeline through PostgreSQL full-text search and pgvector:

```bash
make services-up
make db-init
make index

export ATLAS_RETRIEVAL_MODE=postgres_hybrid
make search QUERY="When is the production deployment window?"
make ask QUERY="When is the production deployment window?"
```

`db-init` uses the configured vector dimensions for new databases. When `make
index` changes an existing index from 256 to 384 dimensions, it requires every
stored chunk to be present in the input corpus and rebuilds vectors and the HNSW
index in one transaction. A partial corpus is rejected before deleting vectors;
a failed reindex rolls back to the original index. Vector queries only compare
embeddings with the exact same model/pooling identifier. Reindexing acquires an
exclusive chunk-table lock; run it during a maintenance window for a shared database.

Run the opt-in integration suite:

```bash
ATLAS_RUN_POSTGRES_TESTS=1 pytest tests/integration
```

Run the concurrent answer-contract smoke test against an API on port 8765:

```bash
python scripts/load_smoke.py --requests 50 --concurrency 10
```

The result is saved under `load/results/` with success rate, throughput, p50,
p95, maximum latency, and contract failures.

## Historical hashing quality baselines

| Pipeline | Recall@1 | Recall@5 | MRR | ACL leakage |
|---|---:|---:|---:|---:|
| Lexical | 94.74% | 100% | 97.37% | 0 |
| Local hybrid | 86.84% | 100% | 94.74% | 0 |
| PostgreSQL hybrid | 86.84% | 100% | 94.74% | 0 |

The deterministic extractive answer baseline currently achieves 100% answer-state
accuracy, 100% refusal recall, and 94.74% citation precision/recall on the small
synthetic dataset. These are development baselines, not production claims.

Each answer response also records a request ID, retrieved evidence count,
requested top-k, measured service latency, completion time, retrieval pipeline,
generation provider, and citation-validation result.

The semantic hybrid run on the same 23-case dataset achieved 94.74% Recall@1,
100% Recall@5, and zero ACL leakage. On `semantic_v1.jsonl` (six paraphrase cases
plus two ACL-denied cases), BM25 achieved 16.67% Recall@1 and 33.33% Recall@5;
semantic hybrid achieved 50% and 100%. These small synthetic sets demonstrate the
capability and do not establish general retrieval accuracy. See
[evaluation notes](docs/evaluation.md) for reproducible commands and saved results.

Security regressions cover query-based ACL bypass attempts, injected document
instructions, fabricated or unauthorized citations, oversized requests, and
unknown-answer abstention.

## Gemini for free-tier demos

Atlas supports `gemini` as well as `openai` and the offline `extractive` provider.
Both external providers use the same bounded-context, prompt-injection filtering,
structured-answer parsing, exact-quote checks, citation numbering, and service ACL
validation. Retrieval does not change when switching generators.

Install the Gemini HTTP dependency (already included by the `llm` and `rag`
extras), and configure the **backend** `.env`:

```bash
python -m pip install -e ".[gemini]"
```

```dotenv
ATLAS_GENERATION_PROVIDER=gemini
ATLAS_GENERATION_MODEL=gemini-3.5-flash-lite
GEMINI_API_KEY=your-server-side-gemini-key
```

Restart the backend after changing `.env`. `GET /health` reports the active
provider. Never put this key in a `NEXT_PUBLIC_` variable. Existing OpenAI
credentials can stay in `.env` for an explicit later switch; Gemini failures
never trigger a request to OpenAI or another provider.

Google lists free input/output tokens for Gemini 3.5 Flash-Lite on eligible Free Tier
projects. **Verify that the key belongs to a Free Tier project in AI Studio.**
Choosing a free-tier-capable model does not enforce free billing if its project
is on a paid tier. Atlas never activates billing, changes Google account tiers,
or automatically upgrades when quotas run out. Rate/token limits return a clear
HTTP 503 response; retry later. Both browser clients share the project's quotas.

Gemini requests use the native `generateContent` endpoint with a server-side
`x-goog-api-key` header, JSON-schema output, and `store: false`. The HTTP client
has a configured timeout, no automatic retries, and does not follow redirects.
Known credential/access errors and unavailable models return 503; timeouts return
504; invalid, blocked, incomplete, or ungrounded outputs return 502. Provider error
bodies and credentials are never returned to the browser.

Free-tier content may be used to improve Google's products. Use the fictional
corpus for a portfolio demo. No live request involving actual document excerpts
is required by the test suite; tests simulate the native HTTP responses.

Official references: [Gemini API](https://ai.google.dev/api/generate-content),
[pricing](https://ai.google.dev/gemini-api/docs/pricing), and
[billing tiers](https://ai.google.dev/gemini-api/docs/billing).

## LLM answer generation

The pipeline is question -> existing ACL-filtered hybrid retrieval -> LLM
synthesis -> exact-quote and citation validation -> answer and page-level sources.
The search API and both local/PostgreSQL retrieval modes keep their existing
behavior. No document re-ingestion or embedding change is needed.

Install the optional SDK and configure the **backend** `.env` (or export these
variables in the shell running the API):

```bash
python -m pip install -e ".[llm]"
```

```dotenv
ATLAS_GENERATION_PROVIDER=openai
ATLAS_GENERATION_MODEL=gpt-5.6-sol
OPENAI_API_KEY=your-server-side-api-key
ATLAS_GENERATION_TIMEOUT_SECONDS=45
ATLAS_GENERATION_MAX_OUTPUT_TOKENS=4096
ATLAS_GENERATION_MAX_CONTEXT_CHARS=24000
ATLAS_GENERATION_MAX_CHUNK_CHARS=6000
```

Use a model your API account can access that supports the Responses API and
Structured Outputs. Restart the API after changing configuration. `make ask` and
`POST /v1/answer` use the selected generator; `/health` reports its provider.
Keep the key in the server environment; never use a `NEXT_PUBLIC_` variable for it.
The question and selected, accessible document excerpts are sent to OpenAI when
LLM mode is enabled. Requests set `store=False` and provide no tools.

Answers are synthesized in plain language with markers such as `[1]` matching
source-card order. Every generated segment must cite a supplied chunk and an
exact supporting quote. The server rejects missing citations, invented chunk IDs,
and quotes absent from the actual bounded context sent to the model. Source cards
show the verified quote, document, version, and page. As with any RAG system,
validating a quote's existence does not prove that it entails every generated
claim; model answer quality still needs evaluation on representative questions.

Empty or filtered evidence returns `insufficient_evidence` without an API call.
Related but inadequate evidence is evaluated by the LLM, which is instructed to
abstain; abstentions use fixed application text with no sources. The LLM can also
request clarification or explain conflicting sources with citations. Document
and question contents are treated as untrusted data, and known instruction-like
chunks are excluded before generation.

Missing credentials/dependencies, denied model access, quota/rate limits, and
connection failures return HTTP 503; timeouts return 504; malformed, incomplete,
or ungrounded output returns 502. Provider error bodies and credentials are not
returned to clients. Automatic SDK retries are disabled. The browser allows 65
seconds (the configured server timeout is limited to 60) and displays failures
without silently replacing them with demo answers. With no configured API URL,
explicit browser demo mode still works offline.

`ATLAS_GENERATION_PROVIDER=extractive` remains the default so existing offline
runs need no key. Select `openai` or `gemini` explicitly to enable synthesis. The unit suite
uses hashing/extractive defaults and mocks provider HTTP transports, so tests
require no network or API spend:

```bash
pytest
cd apps/web
npm run test:answers
```

Implementation follows the official
[Structured Outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs).

See:

- [Product specification](docs/product-spec.md)
- [Architecture](docs/architecture.md)
- [Evaluation design](docs/evaluation.md)
- [Roadmap](docs/roadmap.md)
- [Deployment guide](docs/deployment.md)

## Safety

All included company information is fictional. Do not add proprietary company
documents, personal data, or credentials to the public repository.

## Employee AI agent

At `/knowledge`, select **Employee agent** for signed-in employee tools, cited
policy answers and confirmation-gated leave requests. The bounded Gemini/OpenAI
planner reuses the existing knowledge gateway and hybrid retriever. An explicitly
selected offline workflow is available for comparison. Employee records,
entitlements, chats, traces and leave requests persist in private SQL storage.
See [the employee agent guide](docs/employee-agent.md) for setup, API behavior,
evaluation commands, deployment files and remaining hosted configuration.
