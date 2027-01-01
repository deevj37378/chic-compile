/** Google's per-minute limit must not be mistaken for the daily one (that switched a model off for an hour). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { generate, GeminiError, restAfter429 } from "../../src/lib/server/gemini.ts";

const refusal = (id: string, delay = "1s") =>
  JSON.stringify({ error: { code: 429, message: "Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 15", details: [{ violations: [{ quotaId: id }] }, { retryDelay: delay }] } });
const MINUTE = "GenerateRequestsPerMinutePerProjectPerModel-FreeTier";
const DAY = "GenerateRequestsPerDayPerProjectPerModel-FreeTier";

test("a per-minute refusal rests the model for the time Google says, a daily one for an hour", () => {
  assert.deepEqual(restAfter429(refusal(MINUTE, "23s")), { perDay: false, ms: 23500 });
  assert.equal(restAfter429(refusal(MINUTE, "900s")).ms, 60000);
  assert.equal(restAfter429(refusal(DAY)).perDay, true);
});

test("when every model is over its minute limit, the call waits and then answers", async () => {
  process.env.GEMINI_API_KEY = "test-key-not-real";
  const real = globalThis.fetch;
  let n = 0;
  globalThis.fetch = (async () => (++n <= 2 ? new Response(refusal(MINUTE), { status: 429 }) : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "yes" }] } }] }), { status: 200 }))) as typeof fetch;
  try {
    const r = await generate([{ role: "user", parts: [{ text: "?" }] }], { models: ["test-a", "test-b"], deadlineMs: 9000 });
    assert.equal(r.text, "yes");
    assert.equal(n, 3);
  } finally {
    globalThis.fetch = real;
  }
});

test("when every model is over its daily limit, it says so at once", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(refusal(DAY), { status: 429 })) as typeof fetch;
  try {
    await assert.rejects(generate([{ role: "user", parts: [{ text: "?" }] }], { models: ["test-c", "test-d"], deadlineMs: 9000 }), (e: GeminiError) => e.code === "daily-limit");
  } finally {
    globalThis.fetch = real;
  }
});
