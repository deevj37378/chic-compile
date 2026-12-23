// Quota limits (in-memory mode): per-visitor daily caps, per-minute caps, judges, refunds.
//   node --conditions=react-server --test test/unit/limits.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.LIMIT_TRYON_VISITOR = "3";
process.env.LIMIT_TRYON_IP = "6";
process.env.LIMIT_TRYON_SITE = "8";
const { spend, refund, remaining } = await import("../../src/lib/server/limits.ts");

const v = (id: string, ip = "1.1.1." + id, judge = false) => ({ id, ip, judge });
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? "error";
  }
};

test("a visitor gets their daily try-ons, then a clear daily-limit error", async () => {
  const a = v("a");
  for (let i = 0; i < 3; i++) assert.equal(await code(spend("tryon", a)), "ok");
  assert.equal(await code(spend("tryon", a)), "DAILY_LIMIT");
  assert.equal((await remaining("tryon", a)).remaining, 0);
});

test("a refund gives the try-on back (failed jobs cost nothing)", async () => {
  const b = v("b");
  for (let i = 0; i < 3; i++) await spend("tryon", b);
  await refund("tryon", b);
  assert.equal(await code(spend("tryon", b)), "ok");
});

test("one IP cannot get around the cap with new visitor ids", async () => {
  const ip = "9.9.9.9";
  let ok = 0;
  for (let i = 0; i < 10; i++) if ((await code(spend("tryon", v("ipuser" + i, ip)))) === "ok") ok++;
  assert.ok(ok <= 6, `got ${ok}`);
});

test("per-minute limit stops bursts", async () => {
  const c = v("burst");
  const results = [];
  for (let i = 0; i < 25; i++) results.push(await code(spend("model", c)));
  assert.ok(results.includes("RATE_LIMITED"));
  assert.ok(results.slice(0, 20).every((r) => r === "ok"));
});

test("judges have their own larger allowance", async () => {
  const j = v("judge1", "7.7.7.7", true);
  const r = await remaining("tryon", j);
  assert.ok(r.limit > 3 && r.remaining > 3);
});
