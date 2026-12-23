import assert from "node:assert/strict";
const origin = "https://atlas-harbor.dmrafanan.workers.dev";
async function check(path, status = 200, cookie = "", data) {
  const response = await fetch(origin + path, {
    redirect: "error",
    headers: { origin, cookie, "content-type": "application/json" },
    ...(data && { method: "POST", body: JSON.stringify(data) }),
    signal: AbortSignal.timeout(15000),
  });
  console.log(path, response.status);
  assert.equal(response.status, status, path);
  return response;
}
for (const path of ["/", "/staff", "/portfolio", "/evals", "/knowledge"]) {
  const html = await (await check(path)).text();
  assert.match(html, /<html/i);
  if (path === "/") {
    assert.match(html, /Harbor/);
    const asset = html.match(/src="(\/assets\/[^"]+\.js)"/);
    if (asset) await check(asset[1]);
  }
}
const inbox = "/api/storefront?view=inbox";
await check(inbox, 403);
await check("/api/staff?view=team", 403);
assert.equal((await (await check("/api/staff")).json()).identity, null);
const login = await check("/api/demo/login", 200, "", {
  email: "admin@example.com", password: "HarborDemo2026!",
});
const cookie = login.headers.getSetCookie().map(s => s.split(";")[0]).join("; ");
assert.ok(cookie);
const result = await (await check(inbox, 200, cookie)).json();
assert.ok(result.sessions.length > 0);
console.log("Isolated demo conversations", result.total);
await check(inbox, 403);
