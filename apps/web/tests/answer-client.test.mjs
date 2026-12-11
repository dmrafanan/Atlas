import assert from "node:assert/strict";
import test from "node:test";
import { fetchAnswer } from "../app/answer-client.ts";

test("explicit demo mode does not contact the backend", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network call"));
  const demo = { answer: "Offline answer" };
  const result = await fetchAnswer("question", ["employees"], null, () => demo);
  assert.equal(result.payload, demo);
  assert.equal(result.live, false);
  assert.equal(fetch.mock.callCount(), 0);
});

test("live answers keep the generated text and allow enough time for the LLM", async (t) => {
  const payload = { answer: "Synthesized answer [1]" };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "http://localhost:8000/v1/answer");
    assert.deepEqual(JSON.parse(options.body), {
      query: "question", user_groups: ["employees"], top_k: 5,
    });
    return Response.json(payload);
  });
  const timeout = t.mock.method(AbortSignal, "timeout", () => new AbortController().signal);
  const result = await fetchAnswer("question", ["employees"], "http://localhost:8000", () => {
    assert.fail("A live answer must not use the extractive demo");
  });
  assert.equal(timeout.mock.calls[0].arguments[0], 65000);
  assert.equal(result.live, true);
  assert.deepEqual(result.payload, payload);
});

for (const status of [502, 503, 504]) {
  test(`HTTP ${status} surfaces a safe error without silently falling back`, async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
      Response.json({ detail: "sensitive provider failure" }, { status }));
    await assert.rejects(
      fetchAnswer("question", ["employees"], "http://localhost:8000", () => {
        assert.fail("Backend errors must not produce demo answers");
      }),
      (error) => !error.message.includes("sensitive") && /answer/i.test(error.message),
    );
  });
}

test("network failures surface an actionable error", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("network failure"); });
  await assert.rejects(
    fetchAnswer("question", ["employees"], "http://localhost:8000", () => assert.fail()),
    /could not be reached/,
  );
});
