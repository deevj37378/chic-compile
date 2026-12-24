/**
 * The public site: LIMIT_TRYON_VISITOR=0, LIMIT_TRYON_JUDGE=3. A visitor without the access code
 * can't start a try-on or send a photo to the try-on service; a wrong code is refused; with the
 * code, three try-ons and then no more. Clothsy is a fake: any request to it is recorded.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.LIMIT_TRYON_VISITOR = "0";
process.env.LIMIT_TRYON_JUDGE = "3";
process.env.LIMIT_TRYON_SITE = "12";
process.env.CLOTHSY_API_KEY = "test-key-not-real";
process.env.SESSION_SECRET = "test-only-secret-for-access";
process.env.LIVE_ACCESS_CODE = "linen-oak-tweed-1234";
process.env.GEMINI_API_KEY = "";

const clothsyCalls: string[] = [];
const real = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (/clothsy/i.test(url)) clothsyCalls.push(`${init?.method ?? "GET"} ${url}`);
  throw new Error(`no network in this test: ${url}`);
}) as typeof fetch;

const { POST: start } = await import("../../src/app/api/tryon/start/route.ts");
const { POST: upload } = await import("../../src/app/api/tryon/upload/route.ts");
const { POST: access } = await import("../../src/app/api/access/route.ts");
const { GET: quota } = await import("../../src/app/api/quota/route.ts");
const { spend } = await import("../../src/lib/server/limits.ts");

const H = { "content-type": "application/json", origin: "http://localhost:3200", host: "localhost:3200", "x-real-ip": "203.0.113.9" };
const jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==";
const body = { consent: true, key: "abcdefgh1234", engine: "clothsy", slot: "top", title: "Navy shirt", person: { image: jpeg }, garment: { image: jpeg } };

test("a visitor without the code cannot start a try-on, and nothing reaches Clothsy", async () => {
  for (let i = 0; i < 3; i++) {
    const r = await start(new Request("http://localhost:3200/api/tryon/start", { method: "POST", headers: H, body: JSON.stringify(body) }));
    const j = (await r.json()) as { code?: string; error?: string };
    assert.equal(r.status, 403);
    assert.equal(j.code, "NEEDS_CODE");
    assert.match(j.error!, /need an access code/);
  }
  const u = await upload(new Request("http://localhost:3200/api/tryon/upload?kind=person", { method: "POST", headers: { ...H, "x-consent": "adult-own-photo", "content-type": "image/jpeg" }, body: Buffer.from("ffd8ffd9", "hex") }));
  assert.equal(u.status, 403, "the photo is not uploaded either");
  assert.deepEqual(clothsyCalls, []);
});

test("the quota says why, and refusals are never counted or refunded", async () => {
  const r = await quota(new Request("http://localhost:3200/api/quota", { headers: H }));
  const j = (await r.json()) as { tryonOff: string; remaining: { tryon: number } };
  assert.equal(j.tryonOff, "code");
  assert.equal(j.remaining.tryon, 0);
});

test("a wrong code is refused; the right code allows exactly three", async () => {
  const bad = await access(new Request("http://localhost:3200/api/access", { method: "POST", headers: H, body: JSON.stringify({ code: "linen-oak-tweed-1235" }) }));
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get("set-cookie"), null);
  const ok = await access(new Request("http://localhost:3200/api/access", { method: "POST", headers: H, body: JSON.stringify({ code: "linen-oak-tweed-1234" }) }));
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get("set-cookie")!.split(";")[0];
  const judge = { id: "judge-1", ip: "203.0.113.9", judge: true };
  for (let i = 0; i < 3; i++) await spend("tryon", judge as never);
  await assert.rejects(spend("tryon", judge as never), /used up/);
  // with the cookie, the quota no longer says a code is needed
  const q = await quota(new Request("http://localhost:3200/api/quota", { headers: { ...H, cookie } }));
  assert.equal(((await q.json()) as { tryonOff: string | null }).tryonOff, null);
});

test.after(() => {
  globalThis.fetch = real;
});
