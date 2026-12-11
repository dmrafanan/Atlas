export type Customer = { id: string; name: string; email: string };
export type Order = {
  id: string; customer_id: string; product: string; amount: number; currency: string;
  status: string; ordered_at: string; delivered_at: string | null;
  estimated_delivery: string; tracking: string;
};
export type Ticket = {
  id: string; customer_id: string; order_id: string | null; kind: string;
  summary: string; status: string; created_at: string;
};
export type Policy = {
  id: string; title: string; version: string; effective_date: string; text: string;
};
export type HistoricalCase = {
  id: string; split: string; source: string; provenance: string;
  messages: { role: string; text: string }[]; reference_summaries: string[];
};
export type Workspace = {
  company: string; store: string; demo_date: string; provenance: string;
  customers: Customer[]; orders: Order[]; tickets: Ticket[]; policies: Policy[];
  historical_cases: HistoricalCase[];
  dataset: { name: string; source: string; imported: number; train: number;
    validation: number; test: number; status: string };
  agent_available: boolean; agent_provider: string | null;
};
export type Run = {
  case_id: string; request_id: string; query: string; case_state: CaseState;
  clarification: { question: string; missing_fields: string[] } | null;
  policy_answer: { state: string; answer: string; method: string;
    citations: { chunk_id: string; quote: string | null }[] };
  answer: string; mode: string; stop_reason: string; demo_date: string;
  steps: { tool: string; query: string; status: string; result: unknown; latency_ms: number }[];
  sources: { chunk_id: string; document_id: string; title: string; quote: string;
    version: string; page_number: number }[];
  return_draft: Ticket | null; ticket: Ticket | null;
};
export type CaseState = {
  status: string; intent: string; issue: string; order_id: string;
  missing_fields: string[]; ticket_ids: string[];
};
export type SupportCase = {
  id: string; customer_id: string; state: CaseState; updated_at: string;
  messages: { role: string; text: string; request_id: string }[];
  turns: Run[];
  pending_turn?: { query: string; customer_id: string; order_id: string;
    mode: "agent" | "workflow"; case_id: string | null; request_id: string } | null;
};
export type Evaluation = {
  status: string; mode?: string; passed?: number; total?: number; completed_at?: string;
  cases: { name: string; passed: boolean; expected: string; actual: string;
    latency_ms: number }[];
  historical_summary?: { baseline: string; test_cases: number; metric: string;
    word_overlap_f1: number | null };
  limitations?: string;
};

export function supportApiBase(): string {
  const configured = process.env.NEXT_PUBLIC_ATLAS_API_URL?.replace(/\/$/, "");
  if (configured) return configured;
  if (typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(
    window.location.hostname,
  )) return "http://127.0.0.1:8000";
  throw new Error("Open the local demo with the Atlas API running to access support records.");
}

export async function supportRequest<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${supportApiBase()}/v1/support${path}`, {
      method: body === undefined ? "GET" : "POST",
      ...(body === undefined ? {} : {
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      }),
      signal: AbortSignal.timeout(path === "/run" ? 100000 : 15000),
    });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Open the local")) throw error;
    throw new Error("The support service could not be reached. Check the local API and retry. " +
      "If a request timed out, check Tickets before retrying; completed actions may be saved.");
  }
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error && typeof error === "object" && "detail" in error &&
      typeof error.detail === "string" ? error.detail :
      "The support request could not be completed. Check the selected customer and order.");
  }
  return response.json() as Promise<T>;
}
