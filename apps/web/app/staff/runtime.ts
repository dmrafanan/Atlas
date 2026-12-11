import { env } from "cloudflare:workers";
import { memberFor, type Identity, type StaffConfig } from "./access";
import { sessionIdentity } from "./session";
import type { AuthConfig } from "./supabase";

export type StaffEnv = StaffConfig & AuthConfig & { DB?: D1Database; STAFF_DEV_EMAIL?: string; RESEND_API_KEY?: string; STAFF_EMAIL_FROM?: string };
export const staffEnv = () => env as unknown as StaffEnv;
export function staffDatabase() {
  const db = staffEnv().DB;
  if (!db) throw new Error("Staff database is not configured.");
  return db;
}
export async function staffIdentity(request: Request): Promise<Identity | null> {
  // Local preview is explicitly opt-in. Production compiles this branch out.
  if (import.meta.env.DEV && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname) && staffEnv().STAFF_DEV_EMAIL) {
    const email = staffEnv().STAFF_DEV_EMAIL!.trim().toLowerCase();
    return { userId: `local:${email}`, email, provider: "local" };
  }
  // ChatGPT/Sites identity headers deliberately grant no application access.
  if (!request.headers.get("cookie")) return null;
  return sessionIdentity(staffDatabase(), staffEnv(), request);
}
export async function currentStaff(request: Request) {
  const identity = await staffIdentity(request);
  return identity ? memberFor(staffDatabase(), identity, staffEnv()) : null;
}
