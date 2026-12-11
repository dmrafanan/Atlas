import { StaffError, type Identity } from "./access";

export type AuthConfig = {
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  STAFF_SESSION_SECRET?: string;
  STAFF_SITE_ORIGIN?: string;
};
export type ProviderUser = { id: string; email?: string; email_confirmed_at?: string; banned_until?: string };
export type ProviderSession = { access_token: string; refresh_token: string; expires_in: number; user?: ProviderUser };
// Never permit a privileged key in the public-key slot, even on this server.
function keyRole(key: string | undefined): string | null {
  if (!key) return null;
  if (key.startsWith("sb_publishable_")) return "anon";
  if (key.startsWith("sb_secret_")) return "service_role";
  try {
    const part = key.split(".")[1].replaceAll("-", "+").replaceAll("_", "/");
    return (JSON.parse(atob(part)) as {role?: string}).role || null;
  } catch { return null; }
}
export function authConfigured(config: AuthConfig) {
  return !!(config.SUPABASE_URL && keyRole(config.SUPABASE_PUBLISHABLE_KEY || config.SUPABASE_ANON_KEY) === "anon" && keyRole(config.SUPABASE_SECRET_KEY || config.SUPABASE_SERVICE_ROLE_KEY) === "service_role" && (config.STAFF_SESSION_SECRET?.length || 0) >= 32);
}
export function requireAuthConfig(config: AuthConfig) {
  if (!authConfigured(config)) throw new StaffError("Agent login is being configured. Please contact your administrator.", 503);
  const url = new URL(config.SUPABASE_URL!);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new StaffError("Agent login is not configured correctly.", 503);
  return url.origin;
}

// Supabase Auth's documented GoTrue REST API. Credentials and provider tokens
// remain server-side; no password is persisted or logged by this application.
export async function providerRequest<T>(config: AuthConfig, path: string, body?: unknown, options: { token?: string; admin?: boolean; method?: string } = {}): Promise<T> {
  const origin = requireAuthConfig(config);
  const key = options.admin ? (config.SUPABASE_SECRET_KEY || config.SUPABASE_SERVICE_ROLE_KEY)! : (config.SUPABASE_PUBLISHABLE_KEY || config.SUPABASE_ANON_KEY)!;
  let response: Response;
  try {
    response = await fetch(`${origin}/auth/v1${path}`, {
      method: options.method || (body === undefined ? "GET" : "POST"),
      headers: { apikey: key, ...(options.token ? { Authorization: `Bearer ${options.token}` } : !key.startsWith("sb_") ? { Authorization: `Bearer ${key}` } : {}), "Content-Type": "application/json", "User-Agent": "Harbor-Staff-Server/1.0" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(12000), redirect: "error",
    });
  } catch { throw new StaffError("The sign-in service could not be reached. Please retry.", 503); }
  if (!response.ok) {
    if (response.status === 429) throw new StaffError("Too many attempts. Please wait before trying again.", 429);
    if (response.status >= 500) throw new StaffError("The sign-in service is temporarily unavailable.", 503);
    throw new StaffError("The email, password, or account link could not be verified.", 401);
  }
  if (response.status === 204) return {} as T;
  return await response.json() as T;
}
export function verifiedIdentity(user: ProviderUser): Identity {
  if (!user?.id || !user.email || !user.email_confirmed_at || (user.banned_until && Date.parse(user.banned_until) > Date.now())) throw new StaffError("Verify your email before signing in.", 401);
  return { userId: `supabase:${user.id}`, email: user.email.trim().toLowerCase(), provider: "supabase" };
}
export function validPassword(value: unknown) {
  if (typeof value !== "string" || value.length < 15 || value.length > 128) throw new StaffError("Use a password between 15 and 128 characters. Spaces and passphrases are welcome.");
  return value;
}
