import { tokenHash, StaffError, type Identity } from "./access";
import { providerRequest, verifiedIdentity, type AuthConfig, type ProviderSession, type ProviderUser } from "./supabase";

const SESSION_LIFETIME = 8 * 60 * 60 * 1000;
type Payload = { access: string; refresh: string; accessExpiresAt: number; userId: string };
type SessionRow = { id: string; user_id: string; payload: string; expires_at: number };
const randomToken = () => [...crypto.getRandomValues(new Uint8Array(32))].map(n => n.toString(16).padStart(2, "0")).join("");
const cookieName = (request: Request) => new URL(request.url).protocol === "https:" ? "__Host-harbor_staff" : "harbor_staff";
function sessionCookie(request: Request, token: string, maxAge: number) {
  return `${cookieName(request)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;
}
async function key(config: AuthConfig) {
  if ((config.STAFF_SESSION_SECRET?.length || 0) < 32) throw new StaffError("Agent login is being configured.", 503);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(config.STAFF_SESSION_SECRET));
  return crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function seal(config: AuthConfig, payload: Payload, id: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) }, await key(config), new TextEncoder().encode(JSON.stringify(payload))));
  return `${btoa(String.fromCharCode(...iv))}.${btoa(String.fromCharCode(...ciphertext))}`;
}
async function unseal(config: AuthConfig, encrypted: string, id: string): Promise<Payload> {
  const [iv, ciphertext] = encrypted.split(".").map(part => Uint8Array.from(atob(part), char => char.charCodeAt(0)));
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) }, await key(config), ciphertext);
  return JSON.parse(new TextDecoder().decode(plaintext));
}
function toPayload(session: ProviderSession, userId: string): Payload {
  if (!session.access_token || !session.refresh_token || !Number.isFinite(session.expires_in) || session.expires_in <= 0) throw new StaffError("The sign-in service returned an invalid session.", 503);
  return { access: session.access_token, refresh: session.refresh_token, accessExpiresAt: Date.now() + session.expires_in * 1000, userId };
}
async function sessionId(request: Request) {
  const token = request.headers.get("cookie")?.split(";").map(part => part.trim()).find(part => part.startsWith(`${cookieName(request)}=`))?.split("=")[1];
  return token && /^[a-f0-9]{64}$/.test(token) ? tokenHash(token) : null;
}
export async function startSession(db: D1Database, config: AuthConfig, request: Request, session: ProviderSession, identity: Identity) {
  const token = randomToken(), id = await tokenHash(token), now = Date.now();
  // Always rotate an existing browser session after login or password recovery.
  const oldId = await sessionId(request);
  const statements = [db.prepare("INSERT INTO staff_auth_sessions(id,user_id,payload,created_at,expires_at) VALUES(?,?,?,?,?)")
    .bind(id, identity.userId, await seal(config, toPayload(session, identity.userId), id), now, now + SESSION_LIFETIME)];
  if (oldId) statements.push(db.prepare("DELETE FROM staff_auth_sessions WHERE id=?").bind(oldId));
  statements.push(db.prepare("DELETE FROM staff_auth_sessions WHERE id IN (SELECT id FROM staff_auth_sessions WHERE expires_at<=? LIMIT 100)").bind(now));
  await db.batch(statements);
  return sessionCookie(request, token, SESSION_LIFETIME / 1000);
}
export async function sessionIdentity(db: D1Database, config: AuthConfig, request: Request): Promise<Identity | null> {
  const id = await sessionId(request);
  if (!id) return null;
  const row = await db.prepare("SELECT id,user_id,payload,expires_at FROM staff_auth_sessions WHERE id=? AND expires_at>?").bind(id, Date.now()).first<SessionRow>();
  if (!row) return null;
  let payload: Payload;
  try { payload = await unseal(config, row.payload, id); }
  catch { await db.prepare("DELETE FROM staff_auth_sessions WHERE id=?").bind(id).run(); return null; }
  try {
    if (payload.accessExpiresAt <= Date.now() + 30000) {
      const lock = randomToken();
      const claimed = await db.prepare("UPDATE staff_auth_sessions SET refresh_lock=?,refresh_lock_until=? WHERE id=? AND (refresh_lock_until IS NULL OR refresh_lock_until<?)").bind(lock, Date.now() + 30000, id, Date.now()).run();
      if (!claimed.meta.changes) throw new StaffError("Your session is refreshing. Please retry in a moment.", 503);
      try {
        const latest = await db.prepare("SELECT payload FROM staff_auth_sessions WHERE id=?").bind(id).first<{ payload: string }>();
        if (!latest) return null;
        payload = await unseal(config, latest.payload, id);
        if (payload.accessExpiresAt <= Date.now() + 30000) {
          const refreshed = await providerRequest<ProviderSession>(config, "/token?grant_type=refresh_token", { refresh_token: payload.refresh });
          payload = toPayload(refreshed, row.user_id);
          await db.prepare("UPDATE staff_auth_sessions SET payload=? WHERE id=? AND refresh_lock=?").bind(await seal(config, payload, id), id, lock).run();
        }
      } finally { await db.prepare("UPDATE staff_auth_sessions SET refresh_lock=NULL,refresh_lock_until=NULL WHERE id=? AND refresh_lock=?").bind(id, lock).run(); }
    }
    const user = await providerRequest<ProviderUser>(config, "/user", undefined, { token: payload.access });
    const identity = verifiedIdentity(user);
    if (identity.userId !== row.user_id || payload.userId !== row.user_id) throw new StaffError("Invalid session.", 401);
    return identity;
  } catch (e) {
    if (e instanceof StaffError && e.status === 401) { await db.prepare("DELETE FROM staff_auth_sessions WHERE id=?").bind(id).run(); return null; }
    throw e;
  }
}
export async function endSession(db: D1Database, config: AuthConfig, request: Request) {
  const id = await sessionId(request);
  if (id) {
    const row = await db.prepare("SELECT payload FROM staff_auth_sessions WHERE id=?").bind(id).first<{ payload: string }>();
    await db.prepare("DELETE FROM staff_auth_sessions WHERE id=?").bind(id).run();
    if (row) try { const payload = await unseal(config, row.payload, id); await providerRequest(config, "/logout?scope=local", undefined, { token: payload.access, method: "POST" }); } catch { /* Local invalidation still guarantees logout from this app. */ }
  }
  return sessionCookie(request, "", 0);
}

export async function rateLimit(db: D1Database, subject: string, scope: string, maximum: number, windowMs: number) {
  const now = Date.now(), window = Math.floor(now / windowMs), id = await tokenHash(`${scope}:${subject}:${window}`);
  const row = await db.prepare("INSERT INTO staff_auth_limits(id,count,expires_at) VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET count=count+1 RETURNING count")
    .bind(id, (window + 1) * windowMs).first<{ count: number }>();
  await db.prepare("DELETE FROM staff_auth_limits WHERE id IN (SELECT id FROM staff_auth_limits WHERE expires_at<? LIMIT 100)").bind(now).run();
  if (!row || row.count > maximum) throw new StaffError("Too many attempts. Please wait before trying again.", 429);
}
