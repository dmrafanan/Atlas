import { StaffError } from "../staff/access";
import { publicPolicies, type AssistantAnswer } from "./catalog";
import { checkSandboxShipment } from "./return-execution";
import { database, groundAnswer } from "./server";

const policy = publicPolicies.find(entry => entry.id === "returns")!;
const evidence = [{ id: policy.id, title: policy.title, quote: policy.text }];
const returnIntent = /\b(return|refund|damaged|broken|defective|cracked)\b/i;
const problem = /\b(damaged|broken|defective|cracked|wrong|missing|failed|stopped|won't|doesn't|does not|not working|torn|bent|scratched|shattered|dented|faulty|ripped|dead|jammed)\b/i;
const orderReference = /\bHBR-(?:[A-Z0-9]{8}|DEMO[0-9]{1,2})\b/i;

export async function eligibleOrder(sessionId: string, orderId: unknown) {
  const order = await database().prepare("SELECT id,delivered_at FROM shop_orders WHERE id=? AND session_id=?")
    .bind(String(orderId), sessionId).first<{ id: string; delivered_at: number | null }>();
  if (!order) throw new StaffError("Order not found in this conversation.", 404);
  validateDelivery(order);
  return order;
}

export function validateDelivery(order:{delivered_at?:number|null}) {
  const day = (value: number) => Math.floor((value + 8 * 3_600_000) / 86_400_000);
  const now = Date.now();
  if (!order.delivered_at || day(now) - day(order.delivered_at) > 30 || order.delivered_at > now)
    throw new StaffError("A return needs a delivered order within 30 calendar days (Philippine time). Ask the team about delivery or warranty review.", 422);
}

export async function prepareReturn(sessionId: string, orderId: unknown, reason: unknown, actor: string | null,
  agent?: { traceId: string; revision: number; shipment: Awaited<ReturnType<typeof checkSandboxShipment>>; modelMethod: string; latencyMs: number; usage?: AssistantAnswer["usage"] }) {
  if (typeof reason !== "string" || reason.trim().length < 5 || reason.length > 1500)
    throw new StaffError("Describe the issue in 5–1,500 characters.");
  const db = database(), order = await eligibleOrder(sessionId, orderId);
  const now = Date.now(), traceId = agent?.traceId ?? crypto.randomUUID();
  const [saved] = await db.batch([
    db.prepare(`INSERT OR IGNORE INTO shop_tickets
      (id,session_id,order_id,kind,status,reason,sources,created_by,created_at,updated_at)
      SELECT ?,id,?,'return','draft',?,?,?,?,? FROM shop_sessions WHERE id=?
      AND (? IS NULL OR (revision=? AND mode='auto'))`)
      .bind(traceId, order.id, reason.trim(), JSON.stringify(evidence), actor, now, now, sessionId, agent?.revision ?? null, agent?.revision ?? null),
    db.prepare(`INSERT INTO shop_events(id,session_id,actor_id,action,detail,created_at)
      SELECT ?,?,?,?,?,? WHERE changes()>0`).bind(crypto.randomUUID(), sessionId, actor, agent ? "return_agent_draft" : "return_draft",
      JSON.stringify({ traceId, orderId: order.id, ...(agent && { shipment: agent.shipment, modelMethod: agent.modelMethod, latencyMs: agent.latencyMs, usage: agent.usage }) }), now),
  ]);
  return saved.meta.changes > 0;
}

export type DemoReturns = {
  eligible:(id:string)=>void;
  existing:(id:string)=>boolean;
  draft:(orderId:string,reason:string)=>void;
};
export async function investigateReturn(sessionId: string, revision: number, text: string,
  previous: { method: string | null; customerText: string } | null, demo?:DemoReturns): Promise<AssistantAnswer | null> {
  const continuing = previous?.method === "return_agent_clarification";
  const explicit = orderReference.test(text);
  const isPolicyQuestion = /^(?:what(?:'s| is)|how (?:long|many)|where (?:can|do))\b/i.test(text) && !explicit;
  if (!continuing && (!returnIntent.test(text) || isPolicyQuestion)) return null;
  const respond = (reply: string, method: string): AssistantAnswer => ({ text: reply, method, sources: evidence, handoff: false });
  const reason = continuing ? [previous.customerText, text].join(" ").slice(-1500) : text;
  const orderId = (orderReference.exec(text)?.[0] ?? (continuing ? orderReference.exec(previous.customerText)?.[0] : undefined))?.toUpperCase();
  if (!orderId || !problem.test(reason)) {
    const question = !orderId && !problem.test(reason) ? "What’s your order reference, and what went wrong?"
      : !orderId ? "What’s your order reference? You can find it in My orders."
      : "What went wrong with the item?";
    return respond(question, "return_agent_clarification");
  }
  try { if (demo) demo.eligible(orderId); else await eligibleOrder(sessionId, orderId); }
  catch (error) {
    if (!(error instanceof StaffError)) throw error;
    return respond(error.message, "return_agent_ineligible");
  }
  const existing = demo ? demo.existing(orderId) : await database().prepare("SELECT status FROM shop_tickets WHERE session_id=? AND order_id=? AND kind='return'")
    .bind(sessionId, orderId).first<{ status: string }>();
  if (existing) return respond(`A return request for ${orderId} already exists. Check My orders for its current status.`, "return_agent_existing");

  const traceId = crypto.randomUUID(), started = Date.now();
  const [shipment, guidance] = await Promise.all([
    demo ? {status:"disabled" as const} : checkSandboxShipment(orderId, traceId),
    groundAnswer("What does the returns policy say about defective items and staff review?", respond(policy.text, "source_search")),
  ]);
  if (demo) demo.draft(orderId,reason);
  const saved = demo ? true : await prepareReturn(sessionId, orderId, reason, null, {
    traceId, revision, shipment, modelMethod: guidance.method, latencyMs: Date.now() - started, usage: guidance.usage,
  });
  const draft = saved ? `I prepared a return draft for ${orderId}. Open My orders to review and confirm it for staff review.`
    : `Check My orders for the current return request for ${orderId}.`;
  const answer = respond(draft, "return_agent_draft");
  if (guidance.method === "grok_grounded" && guidance.sources.every(source => source.id === "returns"))
    return { ...answer, text: `${draft}\n\n${guidance.text}`, usage: guidance.usage };
  return answer;
}
