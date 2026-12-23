import { StaffError } from "../../staff/access";
import { dispatchReturn, sandboxProvider, trustedWorkflow } from "../../store/return-execution";

export const dynamic = "force-dynamic";

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  if (!trustedWorkflow(request)) return reply({ error: "Workflow access required." }, 403);
  try {
    const text = await request.text();
    if (text.length > 1024) return reply({ error: "Workflow request is too large." }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return reply({ error: "Invalid workflow request." }, 400); }
    if (typeof body !== "object" || !body || Array.isArray(body)) return reply({ error: "Invalid workflow request." }, 400);
    if (body.action === "dispatch") return reply(await dispatchReturn());
    return reply(await sandboxProvider(body.action, body.ticketId, body.orderId, body.leaseId));
  } catch (error) {
    if (error instanceof StaffError) return reply({ error: error.message }, error.status);
    console.error(JSON.stringify({ event: "return_workflow_failed", code: "execution_store_unavailable" }));
    return reply({ error: "Workflow execution is unavailable." }, 503);
  }
}
