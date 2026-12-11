import assert from "node:assert/strict";
export const authPassword = "test-only correct horse battery";
export const authConfig = {
  SUPABASE_URL: "https://auth.example.com", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test-only",
  SUPABASE_SECRET_KEY: "sb_secret_test-only", STAFF_SESSION_SECRET: "test-only-session-encryption-key-32-bytes-minimum",
  STAFF_SITE_ORIGIN: "https://harbor.example", STAFF_ADMIN_EMAIL: "owner@example.com",
};
export function fakeSupabase() {
  const users = new Map(), access = new Map(), refresh = new Map(), recovery = new Map();
  const calls = []; let expiry = 3600, outage = false;
  const add = (email, options = {}) => {
    const user = { id: crypto.randomUUID(), email, password: authPassword, email_confirmed_at: new Date().toISOString(), ...options };
    users.set(email, user); return user;
  };
  add("owner@example.com"); add("outsider@example.com");
  const publicUser = user => { const { password, ...result } = user; return result; };
  const issue = user => {
    const token = `provider-access-${crypto.randomUUID()}`, refreshToken = `provider-refresh-${crypto.randomUUID()}`;
    access.set(token, user); refresh.set(refreshToken, user);
    const session = { access_token: token, refresh_token: refreshToken, expires_in: expiry, user: publicUser(user) };
    expiry = 3600; return session;
  };
  const fetcher = async (url, options = {}) => {
    calls.push({ path: new URL(url).pathname, method: options.method });
    if (url === "https://api.resend.com/emails") return new Response("{}", { status: 200 });
    assert.equal(new URL(url).origin, authConfig.SUPABASE_URL, "all provider requests must go only to the configured auth service");
    if (outage) return new Response("private provider error details", { status: 500 });
    const path = new URL(url).pathname.replace("/auth/v1", ""), body = options.body ? JSON.parse(options.body) : {};
    const fail = (status = 400) => Response.json({ message: "private provider failure" }, { status });
    if (path === "/token") {
      if (new URL(url).searchParams.get("grant_type") === "refresh_token") {
        const user = refresh.get(body.refresh_token); return user ? Response.json(issue(user)) : fail();
      }
      const user = users.get(body.email);
      return user && user.password === body.password && user.email_confirmed_at ? Response.json(issue(user)) : fail();
    }
    if (path === "/admin/users") {
      assert.equal(options.headers.apikey, authConfig.SUPABASE_SECRET_KEY);
      assert.equal(options.headers.Authorization, undefined, "publishable/secret keys are not JWTs and must not be sent as Bearer tokens");
      if (users.has(body.email)) return fail(422);
      assert.equal(body.email_confirm, true);
      return Response.json(publicUser(add(body.email, { password: body.password })));
    }
    if (path === "/recover") {
      if (users.has(body.email)) recovery.set("r".repeat(64), users.get(body.email));
      return Response.json({});
    }
    if (path === "/verify") {
      const user = recovery.get(body.token_hash);
      if (body.type !== "recovery" || !user) return fail();
      recovery.delete(body.token_hash); return Response.json(issue(user));
    }
    const token = options.headers.Authorization?.replace("Bearer ", ""), user = access.get(token);
    if (!user) return fail(401);
    if (path === "/user") {
      if (options.method === "PUT") user.password = body.password;
      return Response.json(publicUser(user));
    }
    if (path === "/logout") return new Response(null, { status: 204 });
    throw new Error(`Unexpected provider request: ${path}`);
  };
  return { users, access, refresh, recovery, calls, fetcher, add, expireNextLogin() { expiry = 1; }, outage(value) { outage = value; } };
}
