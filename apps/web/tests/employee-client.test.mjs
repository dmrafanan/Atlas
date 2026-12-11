import assert from "node:assert/strict";
import test from "node:test";
import { employeeApi } from "../app/employee-client.ts";
import { registerHooks } from "node:module";
registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier.startsWith(".") && !specifier.match(/\.[a-z]+$/)) {
    try { return nextResolve(`${specifier}.ts`, context); } catch { /* use normal resolution */ }
  }
  return nextResolve(specifier, context);
}});
const { authConfigured, providerRequest } = await import("../app/staff/supabase.ts");
import { authConfig } from "./helpers/supabase-provider.mjs";

test("agent requests use credentials, preserve retry IDs and never fall back on an API failure", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const payload = { query: "balance", mode: "agent", request_id: "retry-reference" };
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "/api/knowledge/v1/agent");
    assert.equal(options.credentials, "include");
    assert.deepEqual(JSON.parse(options.body), payload);
    return Response.json({ detail: "Sign in first." }, { status: 401 });
  };
  await assert.rejects(employeeApi("/api/knowledge", "", payload), /Sign in first/);
  globalThis.fetch = async () => Response.json({ detail: [{ msg: "invalid form" }] }, { status: 422 });
  await assert.rejects(employeeApi("/api/knowledge", "", payload), /could not complete/);
});

test("confirmation and cancellation are explicit separate requests", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "/api/knowledge/v1/agent/approvals/draft-one");
    assert.deepEqual(JSON.parse(options.body), { decision: "confirm" });
    assert.equal(options.method, "POST");
    return Response.json({ status: "pending" });
  };
  assert.deepEqual(await employeeApi("/api/knowledge", "/approvals/draft-one", { decision: "confirm" }), { status: "pending" });
});

test("Supabase rejects swapped key roles and sends secret keys only as server apikey headers", async t => {
  assert.equal(authConfigured(authConfig), true);
  assert.equal(authConfigured({ ...authConfig, SUPABASE_PUBLISHABLE_KEY: authConfig.SUPABASE_SECRET_KEY }), false);
  assert.equal(authConfigured({ ...authConfig, SUPABASE_SECRET_KEY: authConfig.SUPABASE_PUBLISHABLE_KEY }), false);
  const jwt = role => `header.${btoa(JSON.stringify({ role }))}.signature`;
  assert.equal(authConfigured({ ...authConfig, SUPABASE_PUBLISHABLE_KEY: jwt("service_role") }), false);
  assert.equal(authConfigured({ ...authConfig, SUPABASE_PUBLISHABLE_KEY: jwt("anon"), SUPABASE_SECRET_KEY: jwt("service_role") }), true);
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, options) => {
    assert.equal(options.headers.apikey, authConfig.SUPABASE_SECRET_KEY);
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.redirect, "error");
    return Response.json({ id: "new-user" });
  };
  assert.deepEqual(await providerRequest(authConfig, "/admin/users", {}, { admin: true }), { id: "new-user" });
});
