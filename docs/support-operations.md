# Connected support operations

The storefront, `/inbox`, and `/support` now use the same D1 customer sessions,
messages, orders and tickets. The previous Python workspace remains at
`/support/lab` for local benchmark scenarios; its synthetic SQLite records and
historical dataset are deliberately separate from storefront customers.

## End-to-end flow

1. A customer places a simulated storefront order and requests a person in chat.
2. A pending handoff ticket appears beside that conversation and its orders.
3. An agent claims an unassigned conversation. Other agents cannot read or modify
   an assigned colleague's conversation; administrators can oversee and reassign.
4. Staff replies record the verified staff ID. Notes, priority, tags and activity
   history stay in the staff workspace. Internal notes and handler identities are
   excluded from the customer API.
5. For a return demonstration, staff mark the demo order delivered. A customer or
   staff member prepares a draft using the current public return policy. Eligibility
   includes Philippine calendar day 30 after delivery. The customer confirms the
   draft in **My demo orders** before staff can approve or reject it. Eligibility is
   checked again on confirmation. An order has at most one return ticket.
6. Staff complete the handoff ticket and resolve the conversation. The customer can
   rate the resolution and individual answers. A new message reopens the conversation.

No delivery, return, refund or payment affects an external business system.

## Customer recovery and feedback

**My demo orders → Create recovery code** issues a private code shown once and
available as a text download. A second browser uses **Restore my session** to access
the same orders, messages and tickets. Only a SHA-256 hash of the code is saved.
Codes expire in one year; replacing a code invalidates the prior code. Restored
browser access expires after 30 days. Recovery attempts are durably rate-limited.
This is bearer-code recovery, not a customer email account: anyone holding the
code can access that session. Codes belong outside chat and public screenshots.

Ratings range from 1 through 5. Answer feedback must reference an answer in the
current customer's session. Resolution feedback is available only after resolution.
Retries update the same rating; separate resolution episodes retain separate ratings.

## Staff tools and measurement

The inbox supports full-server message/tag/reference search, status and assignment
filters, urgent/high/normal priority, up to eight tags, internal notes and pagination
of 25 conversations. Optional browser notifications require a user gesture and
permission, and operate only while the workspace is open; they are not background
push notifications. Polling refreshes customer and staff messages.

`/staff/analytics` and `GET /api/storefront?view=analytics` require an administrator.
The dashboard includes the current queue and workload, 30-day replies/resolutions,
mean first response and resolution duration, customer ratings with sample counts,
human handoff rate, assistant latency, fallback methods and recent activity.
Response/resolution durations start at the request for human help. Legacy replies
without handler IDs are excluded from per-agent measurements. Provider token counts
are recorded when returned; the app does not invent missing usage or dollar costs.

## Migration and checks

`apps/web/drizzle/0003_support_operations.sql` is additive. Apply it once after
0000–0002 to an existing local database; Sites applies pending hosted migrations
when deploying. Existing sessions, orders and messages are retained. The migration
includes custom partial unique indexes and a rating CHECK constraint; preserve
these when generating later migrations.

From `apps/web`:

```sh
npm run typecheck
npm run build
npm run test:staff
npm run test:operations
node --experimental-strip-types --test tests/rendered-html.test.mjs
```

The operations tests run the compiled Worker against real in-memory SQLite and
a fake identity provider. They cover ownership, cross-agent restrictions, concurrent
claims, reply retries, return confirmation and boundaries, recovery rotation/expiry,
feedback, metrics, search/pagination and signed knowledge-gateway identities.
They do not establish live Supabase login or SMTP delivery.

## Hosted setup still required

The existing Supabase project is `rdylcwliwizjvunbdggw`. Its URL, publishable key and validated backend secret
are configured in Sites. The deployed app reports `authReady: true`. Public signup is disabled and email confirmation is enabled.
The existing administrator's email was still unconfirmed at verification time.

The backend key has been transferred securely from local configuration into the
Site secrets and applied through deployment (environment revision 4). Retain the
32+ character `STAFF_SESSION_SECRET`. Complete the existing administrator email
verification and password setup yourself. Do not paste passwords or secret keys into chat.
Configure the canonical Site URL, `/staff/reset` redirect and recovery template
described in `apps/web/AGENT-AUTH.md`. Configure SMTP for recovery email delivery;
Resend invitation delivery is independent and remains optional because private
invitation links can be shared directly. Then verify real login, invitation acceptance,
recovery, logout and revocation on the hosted app.

The private knowledge gateway additionally needs a reachable Python backend and
matching signing secrets; see `knowledge-workspace.md`. Public storefront features
and D1 support operations do not require that Python service.

## Sandbox return execution

The connected return agent and n8n integration are described in
[Atlas sandbox return workflow](return-workflow.md).

## Support quality review

In **Live inbox** or **Orders & cases**, filter by **Resolved**, open a
conversation, and select **Run quality review**. Staff can inspect the flagged
reply, supporting policy when applicable, and a suggested next step. A review
is saved with the current resolution cycle and is visible under the existing
case permissions. It does not send a message or change the case outcome.

With the existing Grok configuration, Atlas reviews up to the latest 40
messages from the resolution cycle against the current public policies. It
validates all returned quotes against their original messages or policies.
Verified rules flag unanswered cases, explicit claims of payment refunds and
return periods that contradict the current policy. When there is no reply in
a complete transcript the rule is sufficient. Otherwise Atlas merges validated
Grok findings with the rules and marks overlapping evidence once. A failed
model validation leaves the review unsaved for retry. The public demo uses
the rules alone. In a fresh fictional demo workspace, open **Refund promise · QA
sample** for a case with a flagged reply and policy excerpt.

## Support triage

Open an active conversation in **Live inbox** or **Orders & cases** and select
**Prepare case brief**. The brief links to the customer's issue and the latest
reply, shows the verified order and return or handoff status when available,
and includes relevant policy, missing details and a suggested next step.
**Use suggested reply** copies the suggestion into an empty reply box for editing.
**Send reply** is the existing staff action that publishes it to the customer.

The brief uses recent messages from the selected case and the same staff and
assignment permissions as the inbox. When configured, Grok can select an exact
customer quote from recent messages. Atlas checks the quote against the case
and builds order facts, return status and reply suggestions from its records
and templates. The public sample workspace and provider failures use the
labeled rule-based brief. Briefs stay in the open workspace. A case update
requires preparing a fresh brief.
