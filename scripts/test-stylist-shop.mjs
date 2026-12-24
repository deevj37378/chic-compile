// The stylist runs a shop search in the same reply (no "I'll search…" and stop), and shows no raw **.
// Uses the free Gemini text agent; no try-on. node scripts/test-stylist-shop.mjs [url] [message]
import { chromium } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [url = "http://localhost:3201", msg = "I need a black suit for a wedding", kind = "desktop"] = process.argv.slice(2);
const phone = kind === "phone";
const dir = mkdtempSync(join(tmpdir(), "cc-sty-"));
const ctx = await chromium.launchPersistentContext(dir, { channel: "chrome", args: ["--use-angle=metal"], ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }) });
const pg = ctx.pages()[0];
const errors = [];
pg.on("pageerror", (e) => errors.push(e.message));
await pg.goto(url);
await pg.locator(".loader.is-done").waitFor({ state: "attached", timeout: 90000 });
await pg.getByRole("button", { name: /Ask the stylist/ }).first().click();
await pg.locator("#stylist-text").fill(msg);
await pg.locator("#stylist-text").press("Enter");
const t0 = Date.now();
const got = await Promise.race([
  pg.locator(".stylist .product-cards").first().waitFor({ timeout: 120000 }).then(() => "cards"),
  pg.locator(".stylist .msg.is-error").first().waitFor({ timeout: 120000 }).then(() => "error"),
]).catch(() => "timeout");
await pg.waitForTimeout(4000);
const log = await pg.locator(".stylist-log").innerText();
console.log(`${got} after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(log.slice(0, 1500));
console.log(/\*\*/.test(log) ? "FAIL raw ** in the chat" : "no raw **");
await pg.screenshot({ path: `private/shots/stylist-suit-${kind}.png` });
console.log(errors.length ? `page errors: ${errors.join(" | ")}` : "no page errors");
await ctx.close();
rmSync(dir, { recursive: true, force: true });
process.exit(got === "cards" ? 0 : 1);
