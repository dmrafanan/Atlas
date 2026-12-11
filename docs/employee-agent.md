# Employee assistant

Open `/knowledge` → **Employee agent**. This is a single-organization service. It
reuses the existing staff Supabase session, active D1 membership, signed knowledge
gateway, FastAPI service and ACL-filtered local/Postgres/pgvector RAG. Employee
records and entitlements are provisioned separately; being a staff administrator
never supplies somebody else's employee identity or grants their leave balance.

## Tool and approval flow

`POST /v1/agent` accepts `query`, a stable `request_id`, optional `conversation_id`,
`mode` (`agent` or explicitly selected `workflow`), and an optional typed `leave`
form. Client-provided identity, groups, arbitrary tool names and approval flags are
rejected. An authenticated `employees` principal and active employee profile are
required, including in development. There is no unsigned employee demo access.

The Gemini or OpenAI structured planner chooses one step at a time. The loop caps
steps, planner call duration, output size and the overall model-call budget; it stops
on repeated tool calls. Provider failure never switches silently to another provider
or an offline workflow. The offline workflow is a deterministic comparison, not an
AI accuracy claim. Recent context includes up to three owner/scope-bound questions;
prior model answers are not treated as evidence.

- `search_employee_documents`: existing hybrid retrieval and grounded synthesis,
  exact quotes and page/version citations, with current permission checks.
- `get_leave_balance`: signed-in employee only; provisioned entitlement minus pending
  and approved requests. No entitlement is invented from a handbook.
- `check_leave_calendar`: supplied form dates; own overlap count and anonymous team
  overlap count. Coworker names, reasons and individual schedules are never returned.
- `submit_leave_request`: prepares an expiring draft only, after cited leave policy,
  balance and calendar checks. Tool arguments cannot replace the explicit leave form.

Only `POST /v1/agent/approvals/{draft_id}` with `{"decision":"confirm"}` creates a
pending leave request. `cancel` resolves a draft without a request. The UI shows the
exact type, dates, reason, working-day count and state before the separate confirm
button. The gateway rejects cross-origin writes. The model cannot call confirmation.

Confirmation rechecks owner, exact group scope, active employment, current cited
policy, expiry, balance, dates and overlap under a per-employee transaction lock.
Same confirmation retries return the same request. Concurrent overlapping requests
cannot both commit. Draft creation is also retry safe after a partial failed turn.
Drafts expire after 15 minutes. Submitted requests are **pending HR review**.

The initial leave calendar uses Monday–Friday, whole days, same-year requests of at
most 61 calendar days, no past start dates and annual/sick types. Dates use the configured
`ATLAS_EMPLOYEE_TIMEZONE` (default `Asia/Manila`). Holidays, half days,
regional workweeks, accrual, payroll, manager notifications and an external HRIS are
not configured. Set entitlements according to your real policy. Team overlap is
informational; own overlap and insufficient balance block submission. Records live
in Atlas; this does not claim an external HR system has received them.

## Authentication and secrets

Keep `SUPABASE_SECRET_KEY` (or legacy service-role key), session encryption secret
and gateway signing secret in Worker runtime secrets. Never use public-prefixed
variables or hosting metadata for these. The provider adapter rejects privileged
keys in the public-key slot and uses `apikey` for modern secret keys. User provider
tokens remain encrypted server-side; session revalidation and current D1 membership
run for each gateway request. Neither user-editable Supabase metadata nor browser
role selectors authorize tools. See [staff auth](../apps/web/AGENT-AUTH.md).

This follows the [Supabase API key guidance](https://supabase.com/docs/guides/getting-started/api-keys),
[official OpenAI structured-output schema](https://developers.openai.com/api/docs/guides/structured-outputs)
and [Gemini structured-output guidance](https://ai.google.dev/gemini-api/docs/structured-output).
Structured output constrains tool selection; server code enforces every permission.

## Provision and deploy

1. Configure the existing Supabase URL, publishable key, server secret key,
   `STAFF_SESSION_SECRET`, administrator email, site origin, invitations and recovery
   email delivery. Add an invited active D1 staff member for each employee.
2. Set the same 32+ character `ATLAS_KNOWLEDGE_SECRET` on Worker and Python.
   Set the Worker's `ATLAS_API_URL` to the exact HTTPS Python endpoint. Set Python
   `ATLAS_ENVIRONMENT=production`. The service fails closed without the signing secret.
3. Configure durable storage. `ATLAS_EMPLOYEE_DATABASE_URL` defaults to a private
   SQLite file for a single instance; use `postgresql+psycopg://...` for shared
   instances/Supabase, with TLS and a trusted backend connection. Run:

   ```sh
   python -m atlas.employee.admin init
   python -m atlas.employee.admin provision \
     --user 'supabase:ACTUAL_AUTH_USER_UUID' --team engineering \
     --year 2026 --annual 20 --sick 10
   ```

   The operator sets actual entitlements; this command does not create an Auth
   user. Repeat for each employee/year. Provisioning updates the year's total
   entitlement and preserves existing reservations; it does not add new days.
4. PostgreSQL initialization creates the private `atlas_employee` schema and
   enables RLS on every table without public policies. Do not expose this schema
   through Supabase's Data API or grant it to `anon`/`authenticated`. The trusted
   backend table-owner connection performs authorization in server code. Existing
   knowledge-schema initialization also enables RLS on document/chunk tables;
   re-run `make db-init` as their owner before exposing an existing database.
5. Ingest authorized policy PDFs, preload the configured embedding model, and, for
   `ATLAS_RETRIEVAL_MODE=postgres_hybrid`, initialize/index with the same embedding
   dimensions and model. Existing PDF lifecycle endpoints support local file mode;
   Postgres ingestion/indexing uses the CLI and document mutation APIs fail closed.
6. Configure `ATLAS_GENERATION_PROVIDER=gemini` or `openai`, its model and server API
   key. Optional `ATLAS_EMPLOYEE_INPUT_USD_PER_MILLION` and
   `ATLAS_EMPLOYEE_OUTPUT_USD_PER_MILLION` enable estimated USD cost from reported
   usage. Cache discounts are not assumed; unknown pricing/usage returns null.
7. Deploy using `Dockerfile` and `compose.enterprise.yml`, or your Python host.
   The image excludes environment files, data, uploads and frontend secrets and
   runs as a non-root user. The Compose overlay mounts durable storage and binds
   port 8000 on loopback; configure HTTPS ingress and production database credentials.

   ```sh
   docker compose -f docker-compose.yml -f compose.enterprise.yml up -d --build api
   docker compose -f docker-compose.yml -f compose.enterprise.yml exec api \
     python -m atlas.employee.admin init
   ```

   The stock database password in the base Compose file is for local development.
   For production use your managed database and replace both database URLs. Copy
   an existing corpus into `/var/lib/atlas/chunks.jsonl`, import PDFs through the
   signed administrator gateway, or use the CLI. Preload model files into the mounted
   cache. Health is a liveness probe, not proof of model/corpus/database readiness.

Saved knowledge chats remain in the existing durable SQLite store; employee records,
agent turns, audit events and traces use the new configured SQL database. Back up
these databases, corpus and original PDFs together. Deploy one organization per
backend/database; shared multi-tenant hosting is not implemented.

## Tracing, checks and evaluations

Each turn has a trace ID, tool statuses/timings, stop reason, provider usage and cost
estimate. Success and failure metrics persist in the private `traces` table; full
owner-scoped chat/tool results persist in `agent_turns`. Logs contain trace IDs,
tool names, statuses and timings, not prompts, reasons, access tokens or API keys.
Audit events record provisioning, drafts, confirmation and cancellation. The agent
limits generation attempts (including failed retries) to 30 per employee per hour and serializes concurrent chat turns.
Set retention/backup and alert rules for these private records on your deployment.

```sh
python -m pytest
python -m ruff check src tests scripts
python -m atlas.employee.evaluate --mode workflow
# Explicitly calls your configured provider with synthetic data only:
python -m atlas.employee.evaluate --mode agent --output evals/employee/results/live.json
cd apps/web
npm run build
npm run typecheck
npm run test:employee
npm run test:staff
npm run test:operations
npm run test:answers
npm run test:documents
node --test tests/rendered-html.test.mjs
```

Reports live under ignored `evals/employee/results/`, separate from retrieval metrics.
Evaluations cover cited policy, balance, clarification, tool selection, the approval
gate, prompt-injection attempts, owner isolation and idempotent confirmation. They
report completion and latency; exact citations do not prove semantic entailment.
CI also runs the employee tests against a dedicated PostgreSQL service. To reproduce,
set `ATLAS_TEST_EMPLOYEE_DATABASE_URL` to a **disposable test database**; these tests
clear the employee schema's tables. Never point that variable at production.

The current workspace has no Git metadata, so changes are saved directly without a
commit. Hosted Supabase login, email delivery, HTTPS gateway integration, HR
provisioning and production deployment still need validation against actual services.
