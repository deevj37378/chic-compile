// A brand-new visitor (fresh browser profile): every room and the first panels.
// node scripts/shoot-new-user.mjs [url] [desktop|phone]
import { chromium } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [url = "http://localhost:3200", kind = "desktop"] = process.argv.slice(2);
const phone = kind === "phone";
const dir = mkdtempSync(join(tmpdir(), "cc-new-"));
const ctx = await chromium.launchPersistentContext(dir, { channel: "chrome", args: ["--use-angle=metal"], ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }) });
const pg = ctx.pages()[0] ?? (await ctx.newPage());
const errors = [];
pg.on("pageerror", (e) => errors.push(e.message));
const t0 = Date.now();
await pg.goto(url, { waitUntil: "load" });
await pg.locator(".loader.is-done").waitFor({ state: "attached", timeout: 60000 }).catch(() => {});
console.log(`ready after ${Date.now() - t0} ms`);
const shot = (n) => pg.screenshot({ path: `private/shots/new-${kind}-${n}.png` });
await pg.waitForTimeout(1500);
await shot("0-home");
for (let i = 1; i < 5; i++) {
  await pg.locator(".dot").nth(i).click();
  await pg.waitForTimeout(4500);
  await shot(`${i}-room`);
}
await pg.locator(".first-steps .btn").click();
await pg.waitForTimeout(1500);
await shot("5-first-step");
console.log(errors.length ? `page errors:\n${errors.join("\n")}` : "no page errors");
await ctx.close();
rmSync(dir, { recursive: true, force: true });
