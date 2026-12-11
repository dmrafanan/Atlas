import type { Source } from "./atlas-data";
export type LeaveForm = { start_date: string; end_date: string; leave_type: "annual" | "sick"; reason: string };
export type AgentInput = { query: string; request_id: string; conversation_id?: string; mode: "agent" | "workflow"; leave?: LeaveForm };
export type LeaveDraft = LeaveForm & { id: string; working_days: number; expires_at: number; status: string };
export type AgentResult = { conversation_id: string; trace_id: string; answer: string; clarification: string | null; approval: LeaveDraft | null; sources: Source[]; steps: { tool: string; status: string; latency_ms: number }[]; latency_ms: number; stop_reason: string };
export async function employeeApi<T>(base: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${base}/v1/agent${path}`, {
    method: body === undefined ? "GET" : "POST", credentials: "include",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(125000),
  });
  const data = await response.json().catch(() => null) as ({ detail?: unknown } & T) | null;
  if (!response.ok) throw new Error(typeof data?.detail === "string" ? data.detail : "The employee service could not complete this request.");
  return data as T;
}
