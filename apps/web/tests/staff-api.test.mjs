import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { staffDb } from "./helpers/staff-db.mjs";
import { fakeSupabase, authConfig, authPassword } from "./helpers/supabase-provider.mjs";
globalThis.__staffTestEnv = {};
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === "cloudflare:workers") return { url: "data:text/javascript,export const env=globalThis.__staffTestEnv;", shortCircuit: true };
  return nextResolve(specifier, context);
} });
const { default: worker } = await import("../dist/server/index.js");
const origin = "https://harbor.example", authPath = "/api/staff/auth";
const oldIdentity = { "oai-authenticated-user-id": "owner-id", "oai-authenticated-user-email": "owner@example.com" };
// Vinext installs its fetch wrapper on the first request. Initialize that
// before installing provider doubles, so the first test is isolated as well.
const warm = await worker.fetch(new Request(`${origin}/api/staff`), {}, { waitUntil() {}, passThroughOnException() {} });
await warm.text();
const originalFetch = globalThis.fetch;
function fixture(t) {
  for (const key of Object.keys(globalThis.__staffTestEnv)) delete globalThis.__staffTestEnv[key];
  const { db, sqlite } = staffDb(), provider = fakeSupabase();
  Object.assign(globalThis.__staffTestEnv, authConfig, { DB: db });
  globalThis.fetch = provider.fetcher;
  t.after(() => { globalThis.fetch = originalFetch; sqlite.close(); });
  return { db, sqlite, provider };
}
async function request(path, headers = {}, body, extra = {}) {
  const response = await worker.fetch(new Request(`${origin}${path}`, {
    headers: { ...headers, ...(body ? { origin, "Content-Type": "application/json" } : {}), ...extra },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  return { response, status: response.status, data: await response.json() };
}
const cookie = result => ({ cookie: result.response.headers.get("set-cookie")?.split(";")[0] || "" });
async function login(email = "owner@example.com", password = authPassword) { return request(authPath, {}, { action: "login", email, password }); }
async function invite(headers, email = "agent@example.com", role = "agent") {
  const result = await request("/api/staff", headers, { action: "invite", email, role });
  assert.equal(result.status, 201);
  return { ...result.data, token: new URLSearchParams(new URL(result.data.url).hash.slice(1)).get("invite") };
}
const accept = (invitation, email = "agent@example.com", password = authPassword) => request(authPath, {}, { action: "accept", email, password, token: invitation.token });

test("public shopping works without login; ChatGPT headers and development overrides grant no production access", async t => {
  fixture(t); globalThis.__staffTestEnv.STAFF_DEV_EMAIL = "owner@example.com";
  assert.equal((await request("/api/storefront")).status, 200);
  assert.equal((await request("/api/staff", oldIdentity)).data.member, null);
  assert.equal((await request("/api/storefront?view=inbox", oldIdentity)).status, 403);
  assert.equal((await request("/api/staff?view=team", oldIdentity)).status, 403);
  const loopback = await worker.fetch(new Request("http://localhost/api/storefront?view=inbox"), {}, { waitUntil() {}, passThroughOnException() {} });
  assert.equal(loopback.status, 403);
  assert.equal((await login("outsider@example.com")).status, 401);
});

test("verified administrator login creates an opaque secure cookie and encrypts all provider credentials", async t => {
  const { sqlite } = fixture(t);
  const signed = await login(); assert.equal(signed.status, 200);
  const setCookie = signed.response.headers.get("set-cookie");
  for (const flag of ["__Host-harbor_staff=", "HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) assert.ok(setCookie.includes(flag));
  const row = sqlite.prepare("SELECT * FROM staff_auth_sessions").get();
  assert.equal(row.user_id.startsWith("supabase:"), true);
  for (const secret of [authPassword, "provider-access-", "provider-refresh-", authConfig.SUPABASE_SECRET_KEY, setCookie.split("=")[1].split(";")[0]]) assert.ok(!JSON.stringify(row).includes(secret));
  const status = await request("/api/staff", cookie(signed)); assert.equal(status.data.member.role, "admin");
  assert.ok(!JSON.stringify(status.data).includes("access_token"));
  assert.equal((await request("/api/staff?view=team", cookie(signed))).status, 200);
  assert.equal((await request("/api/storefront?view=inbox", { cookie: "__Host-harbor_staff=" + "a".repeat(64) })).status, 403);
});

test("only a valid invitation can create an email/password agent; its email and single-use claim are enforced", async t => {
  const { provider, sqlite } = fixture(t);
  const admin = cookie(await login()), invitation = await invite(admin);
  const team = await request("/api/staff?view=team", admin);
  assert.ok(!JSON.stringify(team.data).includes(invitation.token)); assert.ok(!JSON.stringify(team.data).includes("token_hash"));
  assert.equal((await accept(invitation, "wrong@example.com")).status, 410);
  assert.equal((await accept(invitation, "agent@example.com", "short")).status, 400);
  assert.equal(provider.users.has("agent@example.com"), false);
  assert.equal((await request(authPath, {}, { action: "signup", email: "other@example.com", password: authPassword })).status, 400);
  const signed = await accept(invitation); assert.equal(signed.status, 200);
  assert.equal(provider.users.get("agent@example.com").password, authPassword);
  assert.equal((await request("/api/storefront?view=inbox", cookie(signed))).status, 200);
  assert.equal((await request("/api/staff?view=team", cookie(signed))).status, 403);
  assert.equal((await request("/api/staff", cookie(signed), { action: "invite", email: "other@example.com", role: "admin" })).status, 403);
  assert.equal((await accept(invitation)).status, 410);
  assert.equal(sqlite.prepare("SELECT status FROM staff_members WHERE email='agent@example.com'").get().status, "active");
});

test("revocation deletes sessions and blocks every inbox action; existing passwords cannot be overwritten with invites", async t => {
  const { provider, sqlite } = fixture(t);
  const admin = cookie(await login()); const invitation = await invite(admin);
  const signed = await accept(invitation), agent = cookie(signed), id = (await request("/api/staff", agent)).data.member.user_id;
  assert.equal((await request("/api/staff", admin, { action: "revoke", userId: id })).status, 200);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM staff_auth_sessions WHERE user_id=?").get(id).n, 0);
  assert.equal((await request("/api/storefront?view=inbox", agent)).status, 403);
  for (const action of ["reply", "takeover", "resume", "resolve"]) assert.equal((await request("/api/storefront", agent, { action, sessionId: "a".repeat(64) })).status, 403);
  const fresh = await invite(admin);
  assert.equal((await accept(fresh, "agent@example.com", "a different long password")).status, 401);
  assert.equal(provider.users.get("agent@example.com").password, authPassword);
  assert.equal((await accept(fresh)).status, 200);
  const ownerId = (await request("/api/staff", admin)).data.member.user_id;
  assert.equal((await request("/api/staff", admin, { action: "revoke", userId: ownerId })).status, 400);
});

test("cancelled, expired and replaced invitations cannot create provider accounts", async t => {
  const { provider, sqlite } = fixture(t); const admin = cookie(await login());
  const first = await invite(admin), next = await invite(admin);
  assert.equal((await accept(first)).status, 410);
  assert.equal((await request("/api/staff", admin, { action: "cancel", id: next.id })).status, 200);
  assert.equal((await accept(next)).status, 410);
  const expired = await invite(admin);
  sqlite.prepare("UPDATE staff_invites SET expires_at=0 WHERE id=?").run(expired.id);
  assert.equal((await accept(expired)).status, 410);
  assert.equal(provider.users.has("agent@example.com"), false);
});

test("password recovery is generic and single use; password reset closes all previous sessions", async t => {
  const { provider } = fixture(t);
  const one = cookie(await login()), two = cookie(await login());
  const known = await request(authPath, {}, { action: "recover", email: "owner@example.com" });
  const unknown = await request(authPath, {}, { action: "recover", email: "unknown@example.com" });
  assert.equal(known.status, 200); assert.deepEqual(known.data, unknown.data);
  const nextPassword = "test-only new correct horse battery";
  const changed = await request(authPath, {}, { action: "reset", tokenHash: "r".repeat(64), password: nextPassword });
  assert.equal(changed.status, 200); assert.equal(provider.users.get("owner@example.com").password, nextPassword);
  assert.equal((await request("/api/staff", one)).data.member, null);
  assert.equal((await request("/api/staff", two)).data.member, null);
  assert.equal((await request("/api/staff", cookie(changed))).data.member.role, "admin");
  assert.equal((await request(authPath, {}, { action: "reset", tokenHash: "r".repeat(64), password: nextPassword })).status, 401);
});

test("provider refresh is server-side, app sessions expire, and invalid provider sessions fail closed", async t => {
  const { provider, sqlite } = fixture(t); provider.expireNextLogin();
  const signed = cookie(await login());
  const before = sqlite.prepare("SELECT payload FROM staff_auth_sessions").get().payload;
  assert.equal((await request("/api/staff", signed)).data.member.role, "admin");
  assert.notEqual(sqlite.prepare("SELECT payload FROM staff_auth_sessions").get().payload, before);
  provider.access.clear();
  assert.equal((await request("/api/staff", signed)).data.member, null);
  const another = cookie(await login()); sqlite.exec("UPDATE staff_auth_sessions SET expires_at=0");
  assert.equal((await request("/api/storefront?view=inbox", another)).status, 403);
});

test("logout invalidates the local session even when Supabase is temporarily unavailable", async t => {
  const { provider, sqlite } = fixture(t); const signed = cookie(await login()); provider.outage(true);
  assert.equal((await request("/api/staff", signed)).status, 503);
  const result = await request(authPath, signed, { action: "logout" });
  assert.equal(result.status, 200); assert.ok(result.response.headers.get("set-cookie").includes("Max-Age=0"));
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM staff_auth_sessions").get().n, 0);
  assert.ok(!JSON.stringify(result.data).includes("private provider"));
});

test("login throttling, cross-site rejection, and payload limits apply before credentials are processed", async t => {
  fixture(t);
  for (let i = 0; i < 10; i++) assert.equal((await login("owner@example.com", "incorrect")).status, 401);
  assert.equal((await login()).status, 429);
  assert.equal((await request(authPath, {}, { action: "login", email: "owner@example.com", password: authPassword }, { origin: "https://attacker.example" })).status, 403);
  assert.equal((await request(authPath, {}, { action: "login", password: "x".repeat(9000) })).status, 413);
  assert.equal((await request("/api/staff", {}, { action: "invite" }, { origin: "https://attacker.example" })).status, 403);
});

test("missing credentials leave browsing available and agent access closed", async t => {
  fixture(t); delete globalThis.__staffTestEnv.SUPABASE_URL;
  assert.equal((await request("/api/staff")).data.authReady, false);
  assert.equal((await login()).status, 503);
  assert.equal((await request("/api/storefront")).status, 200);
  assert.equal((await request("/api/storefront?view=inbox", oldIdentity)).status, 403);
});

test("only the configured administrator can migrate an active legacy membership after verified login", async t => {
  const { sqlite } = fixture(t);
  sqlite.prepare("INSERT INTO staff_members(user_id,email,role,status,created_at,updated_at) VALUES('legacy-owner','owner@example.com','admin','active',1,1)").run();
  const signed = await login(); assert.equal(signed.status, 200);
  const row = sqlite.prepare("SELECT * FROM staff_members").get();
  assert.equal(row.provider, "supabase"); assert.ok(row.user_id.startsWith("supabase:"));
  sqlite.exec("UPDATE staff_members SET status='revoked'");
  assert.equal((await login()).status, 401);
});

test("unconfirmed provider identities are refused and invite delivery never exposes credentials", async t => {
  const { provider } = fixture(t);
  const admin = cookie(await login());
  Object.assign(globalThis.__staffTestEnv, { RESEND_API_KEY: "test-only-resend", STAFF_EMAIL_FROM: "Harbor <support@example.com>" });
  const invitation = await invite(admin); assert.equal(invitation.delivery, "sent");
  provider.users.get("outsider@example.com").email_confirmed_at = null;
  assert.equal((await login("outsider@example.com")).status, 401);
  assert.ok(!JSON.stringify(invitation).includes(authConfig.SUPABASE_SECRET_KEY));
});
