import { timingSafeEqual } from "node:crypto";
import { StaffError } from "../staff/access";
import { database, storeEnv } from "./server";

const maxAttempts = 4;
const leaseMs = 45_000;
type ProviderAction = "lookup" | "create" | "shipment";
type Job = {
  ticket_id: string; trace_id: string; attempts: number; session_id: string;
  lease_id: string;
};

export function returnWorkflowConfig() {
  const { N8N_RETURN_WEBHOOK_URL: url, N8N_RETURN_WEBHOOK_SECRET: outbound, ATLAS_N8N_SECRET: inbound } = storeEnv();
  if (!url || !outbound || !inbound || outbound.length < 32 || inbound.length < 32 || inbound === outbound) return null;
  try {
    const target = new URL(url);
    if (target.username || target.password || target.search || target.hash) return null;
    if (target.protocol !== "https:" && !(target.protocol === "http:" && ["localhost", "127.0.0.1"].includes(target.hostname))) return null;
    return { url, outbound, inbound };
  } catch { return null; }
}

export function trustedWorkflow(request: Request) {
  const config = returnWorkflowConfig();
  if (!config) return false;
  const encode = new TextEncoder();
  const expected = encode.encode(`Bearer ${config.inbound}`);
  const provided = encode.encode(request.headers.get("authorization") ?? "");
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

class WorkflowError extends Error {
  constructor(readonly code: string, readonly retryable = true) { super(code); }
}

async function providerCall(action: ProviderAction, traceId: string, details: { ticketId?: string; leaseId?: string; orderId?: string }) {
  const config = returnWorkflowConfig();
  if (!config) throw new WorkflowError("workflow_unconfigured");
  let response: Response;
  try {
    response = await fetch(config.url, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5_000),
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.outbound}` },
      body: JSON.stringify({ action, traceId, ...details }),
    });
  } catch { throw new WorkflowError("workflow_connection"); }
  if (!response.ok) throw new WorkflowError(
    `workflow_http_${response.status}`, response.status === 408 || response.status === 429 || response.status >= 500,
  );
  const result = await response.json().catch(() => null) as {
    traceId?: string; executionId?: string; reference?: string | null; shipment?: string;
  } | null;
  if (result?.traceId !== traceId || typeof result.executionId !== "string" || !/^[\w-]{1,80}$/.test(result.executionId))
    throw new WorkflowError("workflow_invalid_response");
  return result;
}

export async function checkSandboxShipment(orderId: string, traceId: string) {
  if (!returnWorkflowConfig()) return { status: "disabled" } as const;
  const start = Date.now();
  try {
    const result = await providerCall("shipment", traceId, { orderId });
    if (result.shipment !== "delivered" && result.shipment !== "placed") throw new WorkflowError("workflow_invalid_response");
    return { status: result.shipment, executionId: result.executionId, latencyMs: Date.now() - start } as const;
  } catch (error) {
    return { status: "unavailable", error: error instanceof WorkflowError ? error.code : "workflow_unavailable", latencyMs: Date.now() - start } as const;
  }
}

export async function reviewTicket(sessionId: string, ticketId: string, status: string, reviewer: string) {
  const db = database(), now = Date.now();
  const result = await db.batch([
    db.prepare(`UPDATE shop_tickets SET status=?,reviewed_by=?,updated_at=?
      WHERE id=? AND session_id=? AND status='pending'
      AND ((kind='return' AND ? IN ('approved','rejected')) OR (kind='handoff' AND ?='resolved'))`)
      .bind(status, reviewer, now, ticketId, sessionId, status, status),
    db.prepare(`INSERT INTO shop_events(id,session_id,actor_id,action,detail,created_at)
      SELECT ?,session_id,?,'review_ticket',json_object('ticketId',id,'traceId',id,'status',status),?
      FROM shop_tickets WHERE id=? AND changes()>0`).bind(crypto.randomUUID(), reviewer, now, ticketId),
    db.prepare(`INSERT INTO return_executions(ticket_id,trace_id,status,next_attempt_at)
      SELECT id,id,'queued',? FROM shop_tickets
      WHERE id=? AND kind='return' AND status='approved' AND changes()>0 AND ?=1`)
      .bind(now, ticketId, Number(!!returnWorkflowConfig())),
  ]);
  if (result[0].meta.changes) return;
  // The same actor can safely retry an approval whose response was lost.
  const replay = status === "approved" && await db.prepare(`SELECT e.ticket_id FROM return_executions e
    JOIN shop_tickets t ON t.id=e.ticket_id WHERE t.id=? AND t.session_id=? AND t.reviewed_by=? AND t.status='approved'`)
    .bind(ticketId, sessionId, reviewer).first();
  if (!replay) throw new StaffError("This ticket is unavailable or has already been reviewed.", 409);
}

export async function requeueReturn(sessionId: string, ticketId: string, actor: string) {
  const db = database(), now = Date.now();
  if (!returnWorkflowConfig()) throw new StaffError("The n8n workflow is unavailable.", 503);
  const result = await db.batch([
    db.prepare(`UPDATE return_executions SET status='queued',attempts=0,next_attempt_at=?,last_error=NULL
      WHERE status='failed' AND ticket_id IN (SELECT id FROM shop_tickets WHERE id=? AND session_id=?)`).bind(now, ticketId, sessionId),
    db.prepare(`INSERT INTO shop_events(id,session_id,actor_id,action,detail,created_at)
      SELECT ?,?,?,'return_requeued',json_object('traceId',?),? WHERE changes()>0`)
      .bind(crypto.randomUUID(), sessionId, actor, ticketId, now),
  ]);
  if (!result[0].meta.changes) throw new StaffError("Only a failed return can be retried.", 409);
}

export async function dispatchReturn() {
  const db = database(), now = Date.now(), lease = crypto.randomUUID();
  const claimed = await db.prepare(`UPDATE return_executions
    SET status='running',attempts=attempts+1,lease_id=?,lease_until=?
    WHERE ticket_id=(SELECT ticket_id FROM return_executions
      WHERE (status IN ('queued','retrying') AND next_attempt_at<=?) OR (status='running' AND lease_until<=?)
      ORDER BY next_attempt_at,ticket_id LIMIT 1)
    RETURNING ticket_id,trace_id,attempts,lease_id`).bind(lease, now + leaseMs, now, now).first<Job>();
  if (!claimed) return { processed: false };
  const ticket = await db.prepare("SELECT session_id FROM shop_tickets WHERE id=?")
    .bind(claimed.ticket_id).first<Pick<Job, "session_id">>();
  if (!ticket) throw new Error("Return ticket missing.");
  const job = { ...claimed, ...ticket };
  let reference: string | null = null, errorCode: string | null = null, retryable = true;
  const executionIds: string[] = [];
  try {
    const previous = await providerCall("lookup", job.trace_id, { ticketId: job.ticket_id, leaseId: lease });
    executionIds.push(previous.executionId!);
    let result = previous;
    if (previous.reference === null) {
      if (job.attempts > maxAttempts) throw new WorkflowError("attempts_exhausted", false);
      result = await providerCall("create", job.trace_id, { ticketId: job.ticket_id, leaseId: lease });
      executionIds.push(result.executionId!);
    }
    if (typeof result.reference !== "string" || !/^SBX-[a-f0-9]{32}$/.test(result.reference))
      throw new WorkflowError("workflow_invalid_reference");
    reference = result.reference;
  } catch (error) {
    errorCode = error instanceof WorkflowError ? error.code : "workflow_unavailable";
    retryable = !(error instanceof WorkflowError) || error.retryable;
  }
  const doneAt = Date.now();
  const status = reference ? "succeeded" : retryable && job.attempts < maxAttempts ? "retrying" : "failed";
  const detail = { traceId: job.trace_id, attempt: job.attempts, status, errorCode, executionIds, latencyMs: doneAt - now };
  const result = await db.batch([
    db.prepare(`UPDATE return_executions SET status=?,lease_id=NULL,lease_until=NULL,last_error=?,
      provider_reference=?,next_attempt_at=? WHERE ticket_id=? AND lease_id=?`)
      .bind(status, errorCode, reference, doneAt + 30_000 * 2 ** Math.min(job.attempts - 1, maxAttempts), job.ticket_id, lease),
    db.prepare(`INSERT INTO shop_events(id,session_id,action,detail,created_at) SELECT ?,?,'return_execution',?,? WHERE changes()>0`)
      .bind(crypto.randomUUID(), job.session_id, JSON.stringify(detail), doneAt),
  ]);
  if (result[0].meta.changes) {
    const entry = JSON.stringify({ event: "return_execution", ...detail });
    if (status === "failed") console.warn(entry);
    else console.info(entry);
  }
  return { processed: true, traceId: job.trace_id, status: result[0].meta.changes ? status : "lease_lost" };
}

export async function sandboxProvider(action: unknown, ticketId: unknown, orderId: unknown, leaseId: unknown) {
  const db = database();
  if (action === "shipment" && typeof orderId === "string" && /^HBR-[A-Z0-9]{8}$/.test(orderId)) {
    const order = await db.prepare("SELECT status FROM shop_orders WHERE id=?").bind(orderId).first<{status: string}>();
    if (!order) throw new StaffError("Sandbox shipment missing.", 404);
    return { shipment: order.status === "delivered" ? "delivered" : "placed" };
  }
  if (!(action === "lookup" || action === "create") || typeof ticketId !== "string" || !/^[a-f0-9-]{36}$/.test(ticketId) || typeof leaseId !== "string" || !/^[a-f0-9-]{36}$/.test(leaseId))
    throw new StaffError("Invalid sandbox operation.", 400);
  const approved = await db.prepare(`SELECT t.id FROM shop_tickets t JOIN return_executions e ON e.ticket_id=t.id
    WHERE t.id=? AND t.kind='return' AND t.status='approved' AND e.status='running' AND e.lease_id=? AND e.lease_until>?`)
    .bind(ticketId, leaseId, Date.now()).first();
  if (!approved) throw new StaffError("An active approved return is required.", 409);
  if (action === "create") {
    await db.prepare(`INSERT OR IGNORE INTO sandbox_returns(ticket_id,reference,created_at)
      SELECT ticket_id,?,? FROM return_executions WHERE ticket_id=? AND status='running' AND lease_id=? AND lease_until>?`)
      .bind(`SBX-${crypto.randomUUID().replaceAll("-", "")}`, Date.now(), ticketId, leaseId, Date.now()).run();
  }
  const record = await db.prepare("SELECT reference FROM sandbox_returns WHERE ticket_id=?").bind(ticketId).first<{reference: string}>();
  return { reference: record?.reference ?? null };
}
