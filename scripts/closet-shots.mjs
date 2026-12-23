// Screenshots of a realistic upload: start empty, add a flat lay and a single garment, save, view the rail.
//   node scripts/closet-shots.mjs [url] [desktop|mobile] [photos...]
import { chromium } from "playwright";
const [url = "http://localhost:3201", kind = "desktop", ...photos] = process.argv.slice(2);
const files = photos.length ? photos : ["test/fixtures/clothes/outfit.jpg", "test/fixtures/clothes/jumper-sweater.jpg"];
const out = "screenshots/after";
const ctx = await chromium.launchPersistentContext(`pipeline/work/test-profile-${kind}`, {
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"],
  ...(kind === "mobile" ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }),
});
const pg = ctx.pages()[0] ?? (await ctx.newPage());
pg.on("pageerror", (e) => console.log("pageerror", e.message));
await pg.goto(url, { waitUntil: "load" });
await pg.evaluate(() => new Promise((r) => { const q = indexedDB.deleteDatabase("chic-compile"); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
await pg.reload({ waitUntil: "load" });
await pg.waitForTimeout(1500);
await pg.locator(".dot").nth(2).click();
await pg.waitForTimeout(3500);
await pg.getByRole("button", { name: "Add clothes" }).click();
await pg.getByRole("button", { name: "Choose photos" }).click();
await pg.locator(".consent input[type=checkbox]").check();
await pg.getByRole("button", { name: "Agree and continue" }).click();
await pg.locator(".dropzone input[type=file][multiple]").setInputFiles(files);
await pg.waitForFunction((n) => document.querySelectorAll(".job").length >= n && [...document.querySelectorAll(".job")].every((j) => /job-(done|error)/.test(j.className)), files.length, { timeout: 600000, polling: 1000 });
const drafts = await pg.$$eval(".draft", (els) => els.map((e) => `${e.querySelector(".badge").textContent} | ${e.querySelector("select").value} | ${e.querySelector("input").value} | cut-out: ${!!e.querySelector(".check.small:nth-of-type(2) input:checked")}`));
console.log(drafts.join("\n"));
await pg.locator(".review").evaluate((e) => e.scrollIntoView({ block: "start" }));
await pg.waitForTimeout(500);
await pg.screenshot({ path: `${out}/closet-${kind}-realistic-review.png` });
await pg.getByRole("button", { name: /^Save \d+ piece/ }).click();
await pg.waitForTimeout(1200);
await pg.getByRole("button", { name: "Close", exact: true }).click();
await pg.waitForTimeout(3000);
await pg.screenshot({ path: `${out}/closet-${kind}-realistic-rail.png` });
// a closer look at the rail (development camera override)
await pg.evaluate(() => (window.__cam = { pos: [2.3, 1.45, -3.2], look: [2.5, 1.25, -5.45], fov: 50 }));
await pg.waitForTimeout(1500);
await pg.evaluate(() => document.querySelectorAll(".card,.dots,.brand").forEach((e) => (e.style.visibility = "hidden")));
await pg.screenshot({ path: `${out}/closet-${kind}-realistic-rail-close.png` });
await ctx.close();
