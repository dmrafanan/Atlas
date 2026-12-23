import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { registerHooks } from "node:module";

// The page renderer runs in Node; no Cloudflare storage is accessed during SSR.
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === "cloudflare:workers") return { url: "data:text/javascript,export const env = {};", shortCircuit: true };
  return nextResolve(specifier, context);
} });

async function render(path = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request(`http://localhost${path}`, {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the preserved local support benchmark workspace", async () => {
  const response = await render("/support/lab");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /<title>Local support benchmark lab — Atlas<\/title>/);
  assert.match(html, /Every customer\. A clear next step\./);
  assert.match(html, /aria-label="Main navigation"/);
  for (const label of ["Support agent", "Tickets", "Customers", "Orders", "Knowledge base",
    "Historical cases", "Evaluation"]) {
    assert.ok(html.includes(label));
  }
  assert.doesNotMatch(html, /Your site is taking shape|Building your site|codex-preview/);
});

test("bundled demo PDF links resolve to actual PDF assets", async () => {
  for (const id of [
    "employee-handbook-2026", "expense-policy-2026", "information-security-policy-2026",
    "production-deployment-runbook-2026", "remote-work-policy-2026",
  ]) {
    const pdf = await readFile(new URL(`../public/documents/${id}.pdf`, import.meta.url));
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  }
});


test("storefront server-renders the catalogue without a Python backend dependency", async () => {
  const response = await render();
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /Good tech\./);
  assert.match(html, /Store navigation/);
  assert.match(html, /Wireless Headphones/);
  assert.match(html, /A working portfolio demo/);
  assert.match(html, /No real payments/);
});

test("public replay preserves benchmark failures and uses synthetic evidence only", async () => {
  const data = JSON.parse(await readFile(new URL("../public/portfolio/evidence.json", import.meta.url)));
  assert.equal(data.scenarios.length, 14);
  assert.equal(data.summaries.agent.total, 14);
  assert.ok(data.scenarios.some(s => !s.passed));
  assert.ok(data.summaries.agent.incomplete_scenarios > 0);
  assert.equal(data.replays[0].name, "Multi-turn return · initial recording");
  assert.equal(data.replays[0].turns.length, 2);
  for (const c of [...data.scenarios, ...data.replays]) {
    for (const t of c.turns) {
      if (t.result) assert.equal(t.result.provenance, "Synthetic Harbor Electronics records and policies");
    }
  }
});


test("product pages expose their own specifications and reject unknown products", async () => {
  const response=await render("/products/wireless-headphones");
  assert.equal(response.status,200);
  const html=await response.text();
  assert.match(html,/Active noise cancellation/);
  assert.match(html,/Up to 40 hours/);
  assert.match(html,/Add to bag/);
  const missing=await render("/products/not-a-real-product");
  assert.equal(missing.status,404);
});

test("production inbox rejects localhost requests without a staff identity", async () => {
  const response=await render("/api/storefront?view=inbox");
  assert.equal(response.status,403);
  assert.match((await response.json()).error,/Staff sign-in/);
});

test("agent sign-in, invitation acceptance, and team pages render without exposing customer data", async () => {
  for (const [path, text] of [["/staff", "Welcome back, team."], ["/staff/accept", "A place on the team."], ["/staff/team", "Checking agent access"], ["/staff/recover", "Let’s get you back in."], ["/staff/reset", "A fresh start."]]) {
    const response = await render(path);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.includes(text));
    assert.doesNotMatch(html, /Visitor [A-F0-9]{6}/);
    assert.doesNotMatch(html, /signin-with-chatgpt|Sign in with ChatGPT/);
  }
  const inbox = await render("/inbox");
  assert.match(await inbox.text(), /Checking agent access/);
});


test("connected support and analytics pages gate customer data behind verified staff access",async()=>{for(const path of ["/support","/staff/analytics"]){const response=await render(path);assert.equal(response.status,200);const html=await response.text();assert.match(html,/Checking agent access/);assert.doesNotMatch(html,/Internal battery|staff_auth_sessions|token_hash/);}});
