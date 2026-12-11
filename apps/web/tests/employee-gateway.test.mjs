import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";
import { staffDb } from "./helpers/staff-db.mjs";
import { fakeSupabase, authConfig, authPassword } from "./helpers/supabase-provider.mjs";

globalThis.__employeeGatewayEnv = {};
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === "cloudflare:workers") return { url: "data:text/javascript,export const env=globalThis.__employeeGatewayEnv;", shortCircuit: true };
  return nextResolve(specifier, context);
} });
const { default: worker } = await import("../dist/server/index.js");
const origin = "https://harbor.example", secret = "test-only-gateway-signing-secret-at-least-32-characters";
async function request(path, { cookie, body, requestOrigin = origin } = {}) {
  return worker.fetch(new Request(`${origin}${path}`, {
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { origin: requestOrigin, "Content-Type": "application/json" } : {}) },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  }), {}, { waitUntil() {}, passThroughOnException() {} });
}
await (await request("/api/staff")).text();

test("employee gateway verifies a live session, binds signed identity and enforces same-site confirmation", async t => {
  const original = globalThis.fetch, { db, sqlite } = staffDb(), provider = fakeSupabase();
  Object.assign(globalThis.__employeeGatewayEnv, authConfig, { DB: db,
    ATLAS_API_URL: "https://private-api.example", ATLAS_KNOWLEDGE_SECRET: secret });
  const calls = [];
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith("https://private-api.example/")) {
      calls.push({ url: String(url), options });
      const [payload, signature] = options.headers.get("Authorization").replace("Bearer ", "").split(".");
      assert.equal(signature, createHmac("sha256", secret).update(payload).digest("base64url"));
      const identity = JSON.parse(Buffer.from(payload, "base64url").toString());
      assert.equal(identity.sub, `supabase:${provider.users.get("owner@example.com").id}`);
      assert.equal(identity.aud, "atlas-knowledge");
      assert.equal(identity.role, "admin");
      assert.ok(identity.exp > Date.now() / 1000 && identity.exp <= Date.now() / 1000 + 91);
      assert.equal(options.headers.get("cookie"), null);
      assert.equal(options.headers.get("apikey"), null);
      assert.equal(options.redirect, "error");
      return Response.json({ answer: "verified", approval: { id: "draft-one" } });
    }
    return provider.fetcher(url, options);
  };
  t.after(() => { globalThis.fetch = original; sqlite.close(); });
  assert.equal((await request("/api/knowledge/v1/agent", { body: { query: "balance" } })).status, 403);
  const login = await request("/api/staff/auth", { body: { action: "login", email: "owner@example.com", password: authPassword } });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const response = await request("/api/knowledge/v1/agent", { cookie, body: { query: "balance", request_id: "request-one" } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const text = await response.text();
  for (const value of [secret, authConfig.SUPABASE_SECRET_KEY, "provider-access-", "provider-refresh-"]) assert.ok(!text.includes(value));
  assert.equal(calls.length, 1);
  assert.equal((await request("/api/knowledge/v1/agent/approvals/draft-one", { cookie, body: { decision: "confirm" }, requestOrigin: "https://evil.example" })).status, 403);
  assert.equal(calls.length, 1);
  assert.equal((await request("/api/knowledge/v1/agent/approvals/draft-one", { cookie, body: { decision: "confirm" } })).status, 200);
  assert.equal(calls.length, 2);
  assert.equal((await request("/api/knowledge/v1/agent/not-allowed", { cookie })).status, 404);
  sqlite.exec("UPDATE staff_members SET status='revoked'");
  assert.equal((await request("/api/knowledge/v1/agent", { cookie, body: { query: "balance" } })).status, 403);
  assert.equal(calls.length, 2);
});
