# Saved knowledge chats and document management

`/knowledge` retains the public fictional corpus demonstration. When its backend
is reachable, it also offers saved conversations, bounded follow-up context and
administrator document management.

## Saved conversations

`POST /v1/chats`, `GET /v1/chats`, `GET /v1/chats/{id}` and
`DELETE /v1/chats/{id}` manage conversations. Send `conversation_id` and a stable
`request_id` with `/v1/answer`. Completed retries reuse the saved result; changed
payloads with the same request reference are rejected, and concurrent turns are
serialized. Failed turns can retry. Chats are limited to 100 turns each.

Chats belong to the verified staff ID and exact authorized group scope. Another
user or a changed group scope cannot reopen them. In local development, a separate
HttpOnly cookie identifies each browser's demo chats. The frontend uses the same
loopback hostname for web and API so this cookie works across local ports.

For follow-ups containing contextual references, retrieval uses up to three recent
customer questions plus the current question. Previous assistant answers are not
treated as factual sources. Fresh retrieval, group filtering and citation validation
run again. This bounded reference handling is not unrestricted conversational memory.

## Shared/private authentication

The hosted browser calls `/api/knowledge/*`. The Worker verifies the current
Supabase session and active D1 membership, then signs an identity valid for
90 seconds using `ATLAS_KNOWLEDGE_SECRET`. The private FastAPI service checks the
signature, audience and expiry and derives groups from that identity, ignoring
browser-supplied `user_groups`. Agents receive `employees`; administrators receive
the existing employee, HR, finance, engineering, SRE and leadership scopes.

Configure these server-side values:

| Location | Setting | Meaning |
| --- | --- | --- |
| Worker / Sites | `ATLAS_API_URL` | Exact HTTPS origin of the private Python service |
| Worker / Sites | `ATLAS_KNOWLEDGE_SECRET` | 32+ random characters; shared with Python |
| Python | `ATLAS_KNOWLEDGE_SECRET` | Same signing secret; never a public browser variable |
| Python | `ATLAS_ENVIRONMENT=production` | Require signed identity for knowledge APIs |
| Python | `ATLAS_KNOWLEDGE_DB_PATH` | Persistent filesystem path for saved chats and audit |
| Python | `ATLAS_CHUNKS_PATH`, `ATLAS_PDF_UPLOAD_DIR` | Persistent corpus and uploaded PDF storage |

With no signing secret, production knowledge APIs fail closed. The unsigned local
role selector remains a development demo control. The gateway does not forward
browser cookies or accept arbitrary proxy destinations. Administrative evaluation,
uploads and mutations require an administrator. Do not expose the development
server publicly; deploy the production service with HTTPS and durable storage.

## Document controls

**Documents → Manage document** supports:

- changing trusted access groups;
- replacing a PDF while keeping its document ID, title and existing permissions;
- deleting a document and its indexed passages.

`POST /v1/documents/{id}/permissions`, `POST /v1/documents/{id}/replace` and
`DELETE /v1/documents/{id}` implement those controls. Replacement validates the new
PDF before changing the corpus. File locking and atomic writes protect the local
index. Original files are removed only from the configured upload directory and
only if no retained document uses them. Seed files outside that directory remain.
Saved answers citing changed documents are cleared, source links stop serving
deleted evidence, and in-flight answers recheck current evidence before returning.
Administrative mutations are recorded in `/v1/knowledge/audit`.

These lifecycle endpoints currently support the file-backed `local_hybrid` corpus,
including an authenticated production server with a durable filesystem. They fail
closed in PostgreSQL retrieval mode; transactional PostgreSQL lifecycle operations
are a separate deployment extension. Scanned PDFs still require OCR before import.

## Validation and storage

```sh
.venv/bin/python -m pytest tests/test_knowledge_workspace.py tests/test_document_import_api.py
.venv/bin/ruff check src tests
```

Tests cover forged/expired identity, caller-supplied group rejection, source access,
owner/scope isolation, idempotency, follow-up context, atomic invalid replacement,
deletion/permission propagation, concurrent turns and separate local browsers.
SQLite databases, source uploads and generated corpora remain ignored by Git.
Back up the corpus, source directory and conversation database together before
changing the deployment. Live private-backend hosting remains a separate service
from the Cloudflare storefront deployment.
