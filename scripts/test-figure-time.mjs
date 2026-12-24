// Time to "This is how you'll look" with a clean browser, then again (models cached), with the
// sample model (AI-generated). Checks the page stays responsive and shows real stages.
// node scripts/test-figure-time.mjs [url] [desktop|phone]
import { chromium } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [url = "http://localhost:3201", kind = "desktop"] = process.argv.slice(2);
const phone = kind === "phone";
const dir = mkdtempSync(join(tmpdir(), "cc-fig-"));
const ctx = await chromium.launchPersistentContext(dir, { channel: "chrome", args: ["--use-angle=metal", "--enable-unsafe-webgpu"], ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }) });
const errors = [];
async function run(n) {
  const pg = await ctx.newPage();
  pg.on("pageerror", (e) => errors.push(e.message));
  await pg.goto(url);
  await pg.locator(".loader.is-done").waitFor({ state: "attached", timeout: 90000 });
  await pg.locator("button.you").click();
  if (n === 1) {
    await pg.locator(".consent input[type=checkbox]").nth(0).check();
    await pg.locator(".consent input[type=checkbox]").nth(1).check();
    await pg.getByRole("button", { name: "Agree", exact: true }).click();
    await pg.waitForTimeout(3000); // the time a visitor takes to pick a photo
  }
  const t0 = Date.now();
  await pg.getByRole("button", { name: "Use the sample model" }).first().click();
  let stages = new Set(), worst = 0;
  const done = pg.locator(".figure-preview img").first().waitFor({ timeout: 150000 }).then(() => true).catch(() => false);
  let finished = false;
  done.then(() => (finished = true));
  let shot = false;
  while (!finished && Date.now() - t0 < 150000) {
    const a = Date.now();
    const s = await pg.evaluate(() => document.querySelector(".making-steps .is-now")?.textContent?.trim() ?? "").catch(() => "");
    worst = Math.max(worst, Date.now() - a);
    if (s) stages.add(s);
    if (s && !shot && n === 1) {
      await pg.screenshot({ path: `private/shots/figure-making-${kind}.png` });
      shot = true;
    }
    await pg.waitForTimeout(250);
  }
  const ok = await done;
  console.log(`run ${n}: ${ok ? "figure shown" : "NOT shown"} after ${((Date.now() - t0) / 1000).toFixed(1)} s; stages seen: ${[...stages].join(" → ") || "(none, too quick)"}; slowest page reply ${worst} ms`);
  if (n === 2) await pg.screenshot({ path: `private/shots/figure-ready-${kind}.png` });
  await pg.close();
}
await run(1);
await run(2);
console.log(errors.length ? `page errors: ${errors.join(" | ")}` : "no page errors");
await ctx.close();
rmSync(dir, { recursive: true, force: true });
