// With the production headers on: the cut-out models download and run, and a voice session
// starts and answers. Any Content-Security-Policy violation fails the test.
// node scripts/test-csp.mjs [url]
import { chromium } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [url = "http://localhost:3200"] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), "cc-csp-"));
const ctx = await chromium.launchPersistentContext(dir, { channel: "chrome", args: ["--enable-unsafe-webgpu", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"], permissions: ["microphone", "camera"], viewport: { width: 1440, height: 900 } });
const pg = ctx.pages()[0];
const csp = [], errors = [];
pg.on("console", (m) => /Content Security Policy|Content-Security-Policy|violates/i.test(m.text()) && csp.push(m.text().slice(0, 240)));
pg.on("pageerror", (e) => errors.push(e.message));
await pg.goto(url);
await pg.locator(".loader.is-done").waitFor({ state: "attached", timeout: 90000 });
let t0 = Date.now();
await pg.locator("button.you").click();
await pg.locator(".consent input[type=checkbox]").nth(0).check();
await pg.locator(".consent input[type=checkbox]").nth(1).check();
await pg.getByRole("button", { name: "Agree", exact: true }).click();
await pg.getByRole("button", { name: "Use the sample model" }).first().click();
const fig = await pg.locator(".figure-preview img").first().waitFor({ timeout: 150000 }).then(() => true).catch(() => false);
const method = await pg.evaluate(() => document.querySelector(".figure-preview .muted.small")?.textContent ?? "");
console.log(`cut-out: ${fig ? "made" : "FAILED"} in ${((Date.now() - t0) / 1000).toFixed(1)} s (${method})`);
await pg.locator(".figure-preview").getByRole("button", { name: "Use this" }).first().click().catch(() => {});
await pg.keyboard.press("Escape");
t0 = Date.now();
await pg.locator("button.mic").click();
const live = await pg.waitForFunction(() => /mic-(listening|speaking|thinking)/.test(document.querySelector("button.mic")?.className ?? ""), null, { timeout: 30000 }).then(() => true).catch(() => false);
console.log(`voice: ${live ? "connected" : "NOT connected"} after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (live) {
  await pg.locator("#stylist-text").fill("Say hello in one short sentence.");
  await pg.locator("#stylist-text").press("Enter");
  const spoke = await pg.waitForFunction(() => /mic-speaking/.test(document.querySelector("button.mic")?.className ?? "") || !!document.querySelector(".caption-stylist"), null, { timeout: 40000 }).then(() => true).catch(() => false);
  console.log(`voice answer: ${spoke ? "yes" : "NO"}; caption: ${(await pg.locator(".caption").first().textContent().catch(() => ""))?.slice(0, 120)}`);
  await pg.locator("button.mic").click();
}
console.log(csp.length ? `CSP violations:\n${[...new Set(csp)].join("\n")}` : "no CSP violations");
console.log(errors.length ? `page errors: ${errors.join(" | ")}` : "no page errors");
await ctx.close();
rmSync(dir, { recursive: true, force: true });
process.exit(fig && live && !csp.length ? 0 : 1);
