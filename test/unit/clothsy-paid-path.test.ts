/**
 * The paid try-on path, end to end against a fake network: no request leaves this process,
 * so no credit can be spent. Checks what would be sent to Clothsy.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

test("a try-on uploads both photos, starts once with title, consent and idempotency key, and fetches the result", async () => {
  process.env.CLOTHSY_API_KEY = "test-key-not-real";
  const calls: { method: string; url: string; headers: Record<string, string>; body?: string }[] = [];
  const real = globalThis.fetch;
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const jpg = Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = Object.fromEntries(Object.entries((init?.headers as Record<string, string>) ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    calls.push({ method, url, headers, body: typeof init?.body === "string" ? init.body : undefined });
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { "content-type": "application/json" } });
    if (url.endsWith("/images") && method === "POST") return json({ id: `img${calls.length}`, expiresAt: "2026-12-26T00:00:00Z" });
    if (url.endsWith("/tryons") && method === "POST") return json({ id: "t1", status: "pending" });
    if (url.endsWith("/tryons/t1")) return json({ id: "t1", status: "success", resultUrl: "https://results.example.com/r.png" });
    if (url === "https://results.example.com/r.png") return new Response(png, { status: 200, headers: { "content-type": "image/png" } });
    throw new Error(`unexpected request ${method} ${url}`);
  }) as typeof fetch;
  try {
    const { clothsy } = await import("../../src/lib/server/tryon/clothsy.ts");
    const { job } = await clothsy.start({ person: { bytes: jpg }, garment: { bytes: jpg }, title: "Navy athletic shorts, above the knee (bottoms)", key: "abc123def456" } as never);
    assert.equal(job, "t1");
    const r = await clothsy.poll(job);
    assert.equal(r.status, "success");

    const uploads = calls.filter((c) => c.url.endsWith("/images"));
    // person + garment, then the result is uploaded again (free) for the next layer
    assert.equal(uploads.length, 3, "person, garment, and the result for the next layer");
    const starts = calls.filter((c) => c.url.endsWith("/tryons") && c.method === "POST");
    assert.equal(starts.length, 1, "exactly one paid start");
    const body = JSON.parse(starts[0].body!);
    assert.equal(body.consent, true);
    assert.match(JSON.stringify(body), /Navy athletic shorts, above the knee/);
    assert.equal(starts[0].headers["idempotency-key"], "abc123def456");
    assert.equal(starts[0].headers.authorization, "Bearer test-key-not-real");
    assert.ok(calls.every((c) => c.url.startsWith("https://")), "https only");
  } finally {
    globalThis.fetch = real;
  }
});
