import type { Source } from "./catalog";
import type { QualityReview } from "./quality";
export type ChatMessage = { id: string; role: "customer" | "assistant" | "staff"; text: string; sources: Source[]; created_at: number; staff_email?:string; method?:string; latency_ms?:number };
export type ShopSession = { id: string; mode: "auto" | "waiting" | "human" | "resolved"; updated_at: number; revision: number; assigned_to?:string|null; assigned_email?:string; priority?:string; tags?:string; resolved_at?:number|null;customer_name?:string;subject?:string };
export type ShopOrder = { id: string; items: { productId: string; name: string; price: number; quantity: number }[]; subtotal: number; shipping: number; created_at: number; status:string; delivered_at:number|null };
export const returnExecutionLabels: Record<string, string> = {
  queued: "Approved · processing queued", running: "Processing",
  retrying: "Processing delayed · retry scheduled", failed: "Needs staff follow-up", succeeded: "Sandbox return created",
};
export type ReturnExecution = { ticket_id: string; trace_id: string; attempts: number; last_error: string | null; next_attempt_at: number };
export type SupportTicket = {id:string;order_id:string|null;kind:string;status:string;reason:string;sources:Source[];created_at:number;execution_status?:string|null;provider_reference?:string|null};
export type ChatSnapshot = { session: ShopSession; messages: ChatMessage[]; orders: ShopOrder[]; assistant: string; tickets:SupportTicket[];feedback:{message_id:string|null;rating:number;comment:string}[];notes?:{id:string;text:string;staff_email:string;created_at:number}[];executions?:ReturnExecution[];events?:{id:string;action:string;actor_email:string;created_at:number;detail?:string}[] };
export type InboxRow = ShopSession & { preview: string; message_count: number };
export type StaffChatSnapshot = ChatSnapshot & {qualityReview?: QualityReview};
export class ShopRequestError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
export async function shopRequest<T>(action?: string, payload: Record<string, unknown> = {}, view = "chat"): Promise<T> {
  const response = await fetch(action ? "/api/storefront" : `/api/storefront?view=${view}`, {
    ...(action ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...payload }) } : {}),
    signal: AbortSignal.timeout(30000), credentials: "same-origin",
  });
  const data = await response.json() as {error?:string};
  if (!response.ok) throw new ShopRequestError(data.error || "The store service is unavailable. Please try again.", response.status);
  return data as T;
}
