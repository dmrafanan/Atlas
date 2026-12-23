# Atlas sandbox return workflow

The connected storefront uses an order-scoped return agent. In chat, describe a
damaged item and provide its order reference. The agent asks for missing details,
checks the order and the 30-day Philippine calendar window, and creates a draft
with cited return policy. An optional Grok call adds a grounded policy
explanation. The agent also calls a read-only n8n sandbox shipment lookup when
configured. Atlas's own order records determine eligibility.

The customer reviews the draft in **My demo orders** and confirms it. An authorized
staff member approves it from **Orders & cases** or the inbox. With n8n configured,
Atlas saves the staff decision, audit event and execution job in one transaction.
The n8n schedule claims one due job per minute through Atlas. Each job has a lease
and a durable attempt count. Atlas asks n8n to look for an existing sandbox return
before asking it to create one. The sandbox adapter uses a unique ticket key even
when the same request arrives more than once. It creates a synthetic reference in
Atlas's sandbox ledger and has no payment, mail or carrier credentials.

The customer sees progress and the sandbox reference. Staff can see the trace ID,
attempt count, error code, next retry time, and successful n8n execution IDs.
A transient failure retries up to four attempts, with increasing delays of 30,
60 and 120 seconds. Dispatch starts on the next scheduled tick after a job is due.
Expired leases are reclaimable. Staff can requeue a failed job from its ticket.
Manual requeue keeps the trace ID and retained audit history.

## Configure a staging environment

1. Deploy Atlas with migration `apps/web/drizzle/0005_return_execution.sql`
   applied by the existing migration flow. Use the connected storefront with an
   authorized staging staff account. Browser-isolated public sample accounts
   use their own simulated approval path.
2. Import `infrastructure/n8n/atlas-sandbox-returns.json` into n8n. Set the URL
   of both HTTP Request nodes to the Atlas staging URL ending in
   `/api/return-workflow`.
3. Create two Header Auth credentials in n8n. For **Atlas workflow webhook**,
   use header name `Authorization` and value `Bearer <outbound-secret>`.
   For **Atlas workflow API**, use the same header name and value
   `Bearer <inbound-secret>`. Use distinct random secrets of at least 32 characters.
   Assign the first to the webhook node and the second to both HTTP Request nodes.
4. In the Atlas Worker, set `N8N_RETURN_WEBHOOK_SECRET` to the outbound secret,
   `ATLAS_N8N_SECRET` to the inbound secret and `N8N_RETURN_WEBHOOK_URL` to the
   n8n production webhook URL for `atlas-sandbox-returns`. Use HTTPS on hosted
   environments. Local loopback accepts HTTP for testing.
5. Publish the workflow in n8n. Place a synthetic order. Open a staff conversation,
   mark the order delivered, and return the case to **Assistant active**. Report
   damaged goods in customer chat and provide the order reference. Confirm the
   draft in **My demo orders**, then approve it from the inbox. Watch the ticket
   progress from queued to a sandbox return reference.

Execution starts for approvals made after all three Worker settings are present.
Without those settings, the connected inbox uses its existing simulated approval.
The workflow export disables retention of full success and failure payloads. Atlas
logs outcome, latency, trace ID and available execution IDs. Customer text and
credentials are excluded from the n8n request body and execution logs. If jobs remain
queued, check the n8n schedule, webhook credentials, Atlas binding configuration and
the corresponding Worker logs. Failed cases remain visible in their staff tickets.

## Verify in the repository

Run these from `apps/web`:

```sh
npm run typecheck
npm run build
npm run test:operations
npm run test:demo
```

The return workflow test uses a synthetic identity provider and real SQLite. It
exercises ownership, clarification, both approvals, duplicate dispatch, response
loss after creation, backoff, exhausted retries, manual requeue and a reclaimed
lease. With `ATLAS_TEST_N8N_URL`, the same test uses a real n8n webhook. Its test
relay listens on port 18766, and both n8n HTTP Request nodes must target that relay.
The relay uses the synthetic test credentials declared in the test.

Set `ATLAS_TEST_N8N_SCHEDULE=1` with a published n8n workflow to verify that the
scheduled trigger dispatches the recovery job. The test waits up to 75 seconds
for the scheduled run. The test uses a Grok fixture by default. A developer
can opt into one live, policy-only request with `ATLAS_TEST_LIVE_XAI=1` and
their existing development Grok configuration.
