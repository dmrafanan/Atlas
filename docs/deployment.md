# Atlas Deployment Guide

Atlas deliberately separates the public portfolio experience from the private
enterprise backend.

## Public portfolio deployment

`apps/web` is deployable as a read-only synthetic demo. It includes the
fictional Northstar corpus, PDF source files, page-level citation links, role
switching, safe abstention, document inventory, and recorded evaluation
baselines.

If `NEXT_PUBLIC_ATLAS_API_URL` is not set or the API cannot be reached, the web
app uses the `embedded_hybrid_demo` fallback. This makes the portfolio
experience interactive but does not claim that PostgreSQL, pgvector, or an LLM
is running in the public deployment.

Production validation:

```bash
cd apps/web
npm run lint
npm run build
npm audit --omit=dev
```

Before publishing, run the backend regression and local load checks:

```bash
PYTHONPATH=src .venv/bin/pytest -q
PYTHONPATH=src .venv/bin/uvicorn atlas.api.main:app --host 127.0.0.1 --port 8765
python scripts/load_smoke.py --requests 50 --concurrency 10
```

## Local full-stack deployment

Start the database services and index the corpus:

```bash
make services-up
make db-init
make index
```

Run Atlas with the PostgreSQL hybrid retriever:

```bash
export ATLAS_RETRIEVAL_MODE=postgres_hybrid
make api
```

Then run the web app:

```bash
make web-dev
```

The API permits the local web origins declared by `ATLAS_API_CORS_ORIGINS`.
Configure an explicit HTTPS origin before deploying the backend elsewhere.

## Local embedding runtime and credential-gated integrations

Install backend dependencies with `python -m pip install -e ".[dev,rag]"`.
The semantic embedding provider downloads `sentence-transformers/all-MiniLM-L6-v2`
on first use and then runs locally on CPU without credentials. Preload the model
before an offline deployment and set `HF_HUB_OFFLINE=1`. `/health` identifies the
configured provider/model/dimensions; it does not run a model readiness check.
Local mode generates in-memory chunk vectors; PostgreSQL mode requires `make
index` with the same provider/model/dimensions as the API. Restart the API after
configuration changes. The hosted browser fallback remains lexical.

The default answer generator remains deterministic/extractive. External
Gemini and OpenAI adapters require credentials supplied through deployment secrets. Do not
commit API keys to `.env`, source control, build output, or Sites runtime metadata.

Before calling a private backend production-ready, add:

- authenticated identity and authoritative group resolution;
- tenant isolation in every document and chunk query;
- durable trace, feedback, and evaluation-run storage;
- rate limits, request budgets, and abuse controls;
- prompt-injection and data-exfiltration tests;
- backup, recovery, deletion, and re-index procedures;
- load, timeout, retry, and dependency-failure tests;
- monitoring and alerts for retrieval quality, latency, cost, and refusals.

## Customer support portfolio release

`/` now renders the D1-backed storefront, `/inbox` and `/support` the protected
connected staff workflow, and `/portfolio` the recorded case study. `/support/lab`
retains the local Python benchmark workspace. Do not remove its development/loopback
guard to make hosting work. The enterprise browser fallback remains available at `/knowledge`.

See `portfolio/README.md` for the prepared source inventory, evidence, and the
current publication blocker. Public assets contain no historical tweet text, local
SQLite records, uploaded PDFs, provider credentials, or private backend URL.


## Current feature deployment

See [support operations](support-operations.md) for the additive D1 migration,
Supabase setup and real authentication checks, and [knowledge workspace](knowledge-workspace.md)
for signed staff identities and durable Python knowledge storage. Sites hosts the
storefront and staff operations; it does not run the Python semantic model or its
PDF parser. Keep these service boundaries visible in deployment claims.

## Employee assistant deployment

The employee AI agent now reuses signed staff identity, private Supabase sessions,
ACL-filtered document search and persistent SQL records. See the
[employee deployment guide](employee-agent.md) and
[verification report](employee-agent-verification.md) for the supplied container,
Compose overlay, setup commands, measured checks and remaining hosted configuration.
