// Fresh visitor with the AI sample model: add it, then the Atelier (feet and shadow close up,
// the folded phone card). node scripts/shoot-figure.mjs [url] [desktop|phone]
import { chromium } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [url = "http://localhost:3201", kind = "desktop"] = process.argv.slice(2);
const phone = kind === "phone";
const dir = mkdtempSync(join(tmpdir(), "cc-fs-"));
const ctx = await chromium.launchPersistentContext(dir, { channel: "chrome", args: ["--use-angle=metal", "--enable-unsafe-webgpu"], ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }) });
const pg = ctx.pages()[0];
const errors = [];
pg.on("pageerror", (e) => errors.push(e.message));
await pg.goto(url);
await pg.locator(".loader.is-done").waitFor({ state: "attached", timeout: 90000 });
await pg.locator("button.you").click();
await pg.locator(".consent input[type=checkbox]").nth(0).check();
await pg.locator(".consent input[type=checkbox]").nth(1).check();
await pg.getByRole("button", { name: "Agree", exact: true }).click();
await pg.getByRole("button", { name: "Use the sample model" }).first().click();
await pg.locator(".figure-preview img").waitFor({ timeout: 150000 });
await pg.locator(".figure-preview").getByRole("button").first().click();
await pg.waitForTimeout(800);
await pg.keyboard.press("Escape");
await pg.getByRole("button", { name: "Go to Atelier" }).click();
await pg.waitForTimeout(7000);
await pg.screenshot({ path: `private/shots/fig-${kind}-atelier.png` });
if (phone) {
  const fold = pg.locator(".fold");
  if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
  await pg.waitForTimeout(800);
  await pg.screenshot({ path: `private/shots/fig-${kind}-folded.png` });
}
// close-up of the feet
const box = await pg.evaluate(() => ({ w: innerWidth, h: innerHeight }));
await pg.screenshot({ path: `private/shots/fig-${kind}-feet.png`, clip: phone ? { x: 60, y: box.h * 0.45, width: 270, height: 260 } : { x: 520, y: 560, width: 400, height: 220 } });
console.log(errors.length ? `page errors: ${errors.join(" | ")}` : "no page errors");
await ctx.close();
rmSync(dir, { recursive: true, force: true });
