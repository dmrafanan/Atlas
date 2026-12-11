export type StaffMember = { user_id: string; email: string; role: "admin" | "agent"; status: "active" | "revoked" };
export type StaffStatus = { identity: { email: string } | null; member: StaffMember | null; development?: boolean; demo?:boolean; authReady: boolean };
export class StaffRequestError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
export async function staffRequest<T>(action?: string, payload: Record<string, unknown> = {}, view = "status"): Promise<T> {
  const response = await fetch(action ? "/api/staff" : `/api/staff?view=${view}`, {
    credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(20000),
    ...(action ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...payload }) } : {}),
  });
  const data = await response.json() as { error?: string };
  if (!response.ok) throw new StaffRequestError(data.error || "Agent access is unavailable. Please retry.", response.status);
  return data as T;
}
export async function staffAuthRequest<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch("/api/staff/auth", { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...payload }), signal: AbortSignal.timeout(60000) });
  const data = await response.json() as { error?: string };
  if (!response.ok) throw new StaffRequestError(data.error || "Sign-in is unavailable. Please retry.", response.status);
  return data as T;
}
