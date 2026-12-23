# Public test accounts

Open `/staff` and choose **Try admin account** or **Try employee account**.

| Role | Email | Password |
| --- | --- | --- |
| Administrator | admin@example.com | HarborDemo2026! |
| Employee / support agent | employee@example.com | HarborDemo2026! |

These intentionally public credentials authenticate only against isolated demo
workspaces. They never create a Supabase account or production staff membership.
Every browser receives a random HttpOnly workspace cookie and an opaque,
eight-hour staff session. Workspace state expires after seven days. A device or
different browser starts its own sample data; switching roles in one browser keeps
that browser's changes. **Exit demo** restores access to ordinary staff sign-in.

The sample contains ten named customer conversations, including five resolved
cases, three pending tickets, a return awaiting customer confirmation, delivered
orders, internal notes, cited policy passages, resolution ratings and event-based
reports. Seeded timing values are fictional examples, not model measurements.

Try these complete workflows:

1. Open the inbox, select **Sofia Ramos**, then **Open this customer's view**.
   In My orders, review and confirm the return draft. Return to the staff inbox,
   approve the simulated return, send a reply and resolve the case. In customer
   view, rate the resolution. The admin report updates from the recorded events.
2. Use the employee portal to check the fictional leave balance. Include a leave
   form with future working dates, send a message and review the draft. Confirm
   it to reserve days and submit for simulated HR review. Switch to admin and
   open **Leave reviews** to approve or reject. Switch back to employee to see
   the final status; rejection restores reserved days.
3. As admin, create an invitation for an `@example.com` email. Open the generated
   link in the same browser, set a fictional password of 15 or more characters
   and accept it. It creates access only inside that browser's demo. No email is
   sent. Switch back to admin to revoke the demo member.
4. Open Knowledge & documents. Reopen the employee's saved knowledge conversation,
   ask another policy question and open its cited sample PDF. Demo documents are
   read-only and answers use the bundled deterministic extractive search.

Ask Harbor starts in the automatic shopping conversation. With XAI_API_KEY configured,
demo and live shopping chat both send the current question and up to four recent
customer/assistant exchanges to Grok. These calls can incur usage charges.
Demo orders and return drafts stay in the isolated workspace.

**Refresh samples for today** updates untouched examples and keeps saved edits and additions.
The first API visit each Manila calendar day also refreshes the samples. Edited
cases and reviewed leave requests retain their history. The original seven-day
workspace expiration still applies. Real
payments, physical shipping, refunds, HR decisions, fulfillment provider calls and emails are
not performed. Do not enter real customer or employee information in the demo.

`worker/index.ts` intercepts demo API traffic before production routes. Demo
requests use only `demo_workspaces` and `demo_logins`; no demo cookie is accepted
as a production identity. Roles, assignments and leave ownership are checked on
the server. JSON state updates use an optimistic version check so concurrent
updates return a retryable conflict instead of overwriting each other.

Verification: `npm run typecheck`, `npm run build`, then
`node --experimental-strip-types --test tests/*.test.mjs`.
