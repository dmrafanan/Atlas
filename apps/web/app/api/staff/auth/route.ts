import { acceptInvite, memberFor, normalizeEmail, requireMember, StaffError, tokenHash } from "../../../staff/access";
import { staffDatabase, staffEnv } from "../../../staff/runtime";
import { endSession, rateLimit, startSession } from "../../../staff/session";
import { providerRequest, requireAuthConfig, validPassword, verifiedIdentity, type ProviderSession, type ProviderUser } from "../../../staff/supabase";
export const dynamic = "force-dynamic";
const json = (data: unknown, status = 200, cookie?: string) => Response.json(data, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", ...(cookie ? { "Set-Cookie": cookie } : {}) } });
const loginError = () => new StaffError("We couldn’t sign you in. Check your email and password, or use your invitation or password reset link.", 401);
const validEmail = (value: unknown) => {
  if (typeof value !== "string" || value.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value.trim())) throw new StaffError("Enter a valid email address.");
  return normalizeEmail(value);
};
export async function POST(request: Request) {
  const origin = new URL(request.url).origin;
  if (request.headers.get("origin") !== origin) return json({ error: "Use this website to sign in or update your account." }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({ error: "Send a JSON request." }, 415);
  if (Number(request.headers.get("content-length") || 0) > 8192) return json({ error: "Request is too large." }, 413);
  let data: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 8192) return json({ error: "Request is too large." }, 413);
    data = JSON.parse(text);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
  } catch { return json({ error: "Invalid request." }, 400); }
  try {
    const db = staffDatabase(), config = staffEnv();
    if (data.action === "logout") return json({ signedOut: true }, 200, await endSession(db, config, request));
    requireAuthConfig(config);
    if (config.STAFF_SITE_ORIGIN && new URL(config.STAFF_SITE_ORIGIN).origin !== origin) throw new StaffError("Agent login is not configured for this website.", 503);
    const ip = request.headers.get("cf-connecting-ip") || "unknown";
    await rateLimit(db, ip, "auth-ip", 30, 15 * 60 * 1000);
    if (data.action === "recover") {
      const email = validEmail(data.email);
      await rateLimit(db, email, "recover-email", 3, 3600000);
      if (!config.STAFF_SITE_ORIGIN) throw new StaffError("Password recovery is being configured. Contact your administrator.", 503);
      try { await providerRequest(config, `/recover?redirect_to=${encodeURIComponent(`${origin}/staff/reset`)}`, { email }); }
      catch (e) { if (e instanceof StaffError && [429, 503].includes(e.status)) throw e; }
      return json({ message: "If this email has an account, a password reset link will arrive shortly. Check your spam folder too." });
    }
    if (data.action === "reset") {
      const password = validPassword(data.password);
      if (typeof data.tokenHash !== "string" || !/^[a-zA-Z0-9_-]{32,512}$/.test(data.tokenHash)) throw new StaffError("Open the complete password reset link from your email.");
      const session = await providerRequest<ProviderSession>(config, "/verify", { type: "recovery", token_hash: data.tokenHash });
      const user = await providerRequest<ProviderUser>(config, "/user", undefined, { token: session.access_token });
      const identity = verifiedIdentity(user);
      await requireMember(db, identity, config);
      await providerRequest(config, "/user", { password }, { token: session.access_token, method: "PUT" });
      await db.prepare("DELETE FROM staff_auth_sessions WHERE user_id=?").bind(identity.userId).run();
      return json({ signedIn: true }, 200, await startSession(db, config, request, session, identity));
    }
    if (data.action !== "login" && data.action !== "accept") throw new StaffError("Unknown sign-in action.");
    const email = validEmail(data.email);
    if (typeof data.password !== "string" || !data.password || data.password.length > 1024) throw loginError();
    await rateLimit(db, email, "login-email", 10, 15 * 60 * 1000);
    if (data.action === "accept") {
      if (typeof data.token !== "string" || !/^[a-f0-9]{64}$/.test(data.token)) throw new StaffError("This invitation is invalid or no longer available.", 410);
      const invitation = await db.prepare("SELECT email FROM staff_invites WHERE token_hash=? AND expires_at>? AND accepted_at IS NULL AND revoked_at IS NULL")
        .bind(await tokenHash(data.token), Date.now()).first<{ email: string }>();
      if (!invitation || invitation.email !== email) throw new StaffError("This invitation has expired, was cancelled, was used, or belongs to another email.", 410);
    }
    let session: ProviderSession;
    try { session = await providerRequest<ProviderSession>(config, "/token?grant_type=password", { email, password: data.password }); }
    catch (e) {
      if (!(e instanceof StaffError) || e.status !== 401) throw e;
      if (data.action !== "accept") throw loginError();
      const password = validPassword(data.password);
      // A valid email-bound invite confirms ownership. Never overwrite an
      // existing provider user's password through the administrative API.
      try { await providerRequest(config, "/admin/users", { email, password, email_confirm: true }, { admin: true }); }
      catch (error) { if (error instanceof StaffError && [429, 503].includes(error.status)) throw error; throw loginError(); }
      session = await providerRequest<ProviderSession>(config, "/token?grant_type=password", { email, password });
    }
    const user = await providerRequest<ProviderUser>(config, "/user", undefined, { token: session.access_token });
    const identity = verifiedIdentity(user);
    if (normalizeEmail(identity.email) !== email) throw loginError();
    if (data.action === "accept") await acceptInvite(db, identity, data.token);
    const member = await memberFor(db, identity, config);
    if (!member) throw loginError();
    return json({ signedIn: true }, 200, await startSession(db, config, request, session, identity));
  } catch (e) { return e instanceof StaffError ? json({ error: e.message }, e.status) : json({ error: "Agent sign-in is unavailable. Please retry or contact your administrator." }, 503); }
}
