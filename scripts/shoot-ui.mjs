// Readability checks: Closet card, first-steps strip, phone chat over the room card, folded Atelier card.
// node scripts/shoot-ui.mjs [url] [desktop|phone]
import { chromium } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [url = "http://localhost:3201", kind = "desktop"] = process.argv.slice(2);
const phone = kind === "phone";
const dir = mkdtempSync(join(tmpdir(), "cc-ui-"));
const ctx = await chromium.launchPersistentContext(dir, { channel: "chrome", args: ["--use-angle=metal"], ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }) });
const pg = ctx.pages()[0];
const errors = [];
pg.on("pageerror", (e) => errors.push(e.message));
await pg.goto(url);
await pg.locator(".loader.is-done").waitFor({ state: "attached", timeout: 90000 });
const go = async (name) => (await pg.getByRole("button", { name: `Go to ${name}` }).click(), await pg.waitForTimeout(4000));
await go("Closet");
await pg.screenshot({ path: `private/shots/ui-${kind}-closet.png` });
await go("Atelier");
await pg.screenshot({ path: `private/shots/ui-${kind}-atelier-nophoto.png` });
console.log("Atelier without a photo shows Add your photo:", await pg.locator(".card-atelier").getByRole("button", { name: "Add your photo" }).isVisible());
await pg.getByRole("button", { name: /Ask the stylist/ }).first().click();
await pg.waitForTimeout(800);
await pg.screenshot({ path: `private/shots/ui-${kind}-chat.png` });
console.log("room card hidden while chat open:", !(await pg.locator(".card").first().isVisible()));
console.log(errors.length ? `page errors: ${errors.join(" | ")}` : "no page errors");
await ctx.close();
rmSync(dir, { recursive: true, force: true });
