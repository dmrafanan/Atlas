# Harbor Electronics storefront

The main route `/` now opens a working fictional electronics store. The existing
connected staff workspace is at `/support`, the local benchmark lab at `/support/lab`, enterprise knowledge assistant at
`/knowledge`, and measured portfolio replay at `/portfolio`.

## What works

- Eight products with local illustrative photographs, category filtering, text search,
  price sorting, dedicated product pages and specifications, and out-of-stock controls.
- Browser-local shopping bag with quantity controls and persistence across page loads.
- Server-validated simulated checkout. Prices, stock limits, quantities, and shipping
  are checked from the catalogue, not accepted from the browser. Stable checkout IDs
  prevent duplicate orders. No real payment, personal address, or shipment is involved.
- Persistent customer messages and demo orders in Cloudflare D1. A random HttpOnly
  cookie identifies a customer session; only its SHA-256 hash is stored. Customers
  can only see their own session's orders and conversation. My demo orders includes
  private recovery-code creation and restoration on another device. Codes are hashed,
  expire in one year and are rotated by creating a replacement.
- A source-based shopping assistant with catalogue/policy citations, product follow-ups,
  explicit unsupported-question responses, and requests for a person. It does not
  search internal enterprise PDFs or historical customer data.
- Staff inbox at `/inbox`: list/filter conversations, view evidence, take over,
  send replies, resume the assistant, and resolve conversations. A customer can see
  staff replies through polling. A new message reopens a resolved conversation.
- Invite-only support team: `/staff` sign-in, `/staff/accept` invitation acceptance,
  and administrator-only `/staff/team` invitation and membership management.
- Automatic replies are guarded by a session revision and mode check so staff takeover
  invalidates an in-flight generated answer. Both customer and staff message IDs
  prevent duplicate saved messages.

## Assistant modes and limitations

Without a `XAI_API_KEY` Worker secret, the assistant returns exact, relevant
catalogue/policy passages. This is a deterministic search baseline, **not a live
LLM or the original Python MiniLM/BM25 retrieval pipeline**. It can handle product
names, catalogue features, short product follow-ups, store policy keywords, and
simple budget requests. It is not a general conversational model.

Optionally configure the server-only `XAI_API_KEY` and `XAI_MODEL` (default
`grok-4.3`). Both demo and live Ask Harbor pass up to four recent shopper/assistant
turns and a public index to Grok. It rewrites the question and selects allowlisted
IDs. The server retrieves those records and counts by product type for
catalogue questions. A second call uses that evidence to produce
structured answer segments. Returned source IDs and verbatim quotes are validated.
Invalid/failed model output returns the source-search answer; there is no alternate
paid provider or automatic model retry. Quote membership does not prove that every
paraphrase is semantically correct. Never present citation validation as an accuracy
guarantee. Customer messages and retrieved public excerpts go to the configured
provider when this mode is enabled. Keys are not exposed to the browser.

## Local setup

Run from `apps/web`:

```sh
npm run build
WRANGLER_LOG_PATH=.wrangler/migrations.log WRANGLER_SEND_METRICS=false \
  node node_modules/wrangler/bin/wrangler.js d1 execute DB --local \
  --config dist/server/wrangler.json --persist-to .wrangler/state \
  --file drizzle/0000_brainy_the_twelve.sql
WRANGLER_LOG_PATH=.wrangler/migrations.log WRANGLER_SEND_METRICS=false \
  node node_modules/wrangler/bin/wrangler.js d1 execute DB --local \
  --config dist/server/wrangler.json --persist-to .wrangler/state \
  --file drizzle/0001_nifty_prima.sql
WRANGLER_LOG_PATH=.wrangler/migrations.log WRANGLER_SEND_METRICS=false \
  node node_modules/wrangler/bin/wrangler.js d1 execute DB --local \
  --config dist/server/wrangler.json --persist-to .wrangler/state \
  --file drizzle/0002_worthless_bug.sql
npm run dev -- --hostname localhost --port 5173
```

Apply a migration only once to an existing database. New migrations should be
appended rather than editing the existing migration. Open the printed localhost
URL; the Vinext CLI uses `--hostname`, not `--host`.

Local development no longer grants automatic staff access. For an explicit local
administrator preview, set `STAFF_ADMIN_EMAIL` and `STAFF_DEV_EMAIL` to the same
email in `.dev.vars`. Restart the preview after changing these settings. The UI
labels this as a local preview account. To preview an invited agent, set
`STAFF_DEV_EMAIL` to the invited email, open the invitation, and accept it. Leave
`STAFF_DEV_EMAIL` empty to preview anonymous access. This identity override only
works on localhost/loopback in development and is compiled out of production.
Never expose the development server to an untrusted network.

Worker secrets can be put in a local ignored `.dev.vars` file (not the root Python
`.env`). See `.dev.vars.example`; copy only the keys needed by the store service.
Leave the model key empty for the free deterministic demo.

## Hosted setup

The hosting manifest retains the existing Site ID and D1 `DB` binding. Publish
through Sites so storage bindings and pending migrations are applied. Local
records and environment files are not uploaded. The requested hosted audience is
now public: shopping and demo pages require no login, while the staff APIs remain
protected by invite-only Supabase email/password authentication.

See [AGENT-AUTH.md](AGENT-AUTH.md) for Supabase setup, secure server settings,
password-recovery email templates, first-administrator onboarding, invitations,
legacy-account migration, session behavior, and verification limits. ChatGPT
identity headers no longer grant application access. MFA is not yet enforced.

## Checks

```sh
npm run typecheck
node --experimental-strip-types --test tests/store-catalog.test.mjs
npm test
npm run test:staff
# Against a running localhost development preview (creates synthetic test records):
HARBOR_TEST_URL=http://localhost:5173 node --test tests/storefront-api.test.mjs
# With the explicit local staff preview enabled:
HARBOR_TEST_URL=http://localhost:5173 HARBOR_TEST_STAFF=1 node --test tests/storefront-api.test.mjs
```

The API integration checks cover isolated customer sessions, server-side pricing,
shipping, stock rejection, idempotent checkout/messages, unsupported questions,
handoff, staff takeover/reply, resumption, resolution/reopening, and cross-site
request rejection. Browser visual verification and any live model verification
must be reported separately from these checks.

`test:staff` runs after a build. It uses real in-memory SQLite with the migration
schema and the compiled production Worker. It checks bootstrap identity binding,
uninvited denial, email matching, single-use and concurrent acceptance, expiry,
cancellation and replacement, agent/admin separation, quotas, revocation and
re-invitation, cross-site rejection, payload limits, and email success/failure with
a fake provider. It sends no real invitations. Hosted sign-in and actual email
delivery require a configured deployment and must be verified separately.

Photography sources and illustrative-use notes are in `public/harbor/assets.json`.
Photos may depict third-party brands; fictional Harbor specifications come from
`app/store/catalog.ts`, not the pictured models.


## Connected operations (November 12, 2026)

Migration `0003_support_operations.sql` adds assignment, handler IDs, notes, tags,
priorities, return/handoff tickets, recovery codes, feedback and activity events.
It preserves existing customer sessions and orders. Apply it once after 0000–0002.
`/support` uses the same inbox and order data; `/support/lab` preserves the local
Python benchmark workspace. A real-world return is never submitted.

Agents see their assigned conversations and the unassigned queue. Administrators
can see/reassign all conversations and use `/staff/analytics` for measured workload,
reply/resolution counts, response/resolution times, handoff rates, feedback, latency
and provider fallback activity. Notes and handler identities are not returned to
customers. Search and 25-row pagination run on the server. Optional notifications
work while the staff workspace is open and only after the user's permission.

Customers confirm return drafts in My demo orders before staff review. Delivery
and eligibility are verified against that conversation's own order. The return
window includes Philippine calendar day 30 and is checked again on confirmation.
Recovery codes give access to the full customer session; store them privately.

The `/api/knowledge/*` gateway signs short-lived identities after verified staff
login. Configure server-only `ATLAS_API_URL` and `ATLAS_KNOWLEDGE_SECRET`, with the
same signing secret on the production Python server. Saved knowledge chats and
PDF lifecycle controls require that service. The public synthetic demo remains
available without it. Current Supabase URL and publishable key are configured;
its backend secret, administrator confirmation and real email/login validation
remain setup steps in `AGENT-AUTH.md`.

Run `npm run build`, `npm run typecheck`, `npm run test:staff`,
`npm run test:operations` and the rendered HTML tests before publishing changes.
