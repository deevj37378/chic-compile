// Screenshot every room with the visitor's current data (persistent test profile).
//   node scripts/shoot-rooms.mjs [url] [desktop|mobile]   → private/shots/final-<kind>-<n>.png
import { chromium } from "playwright";
const url = process.argv[2] ?? "http://localhost:3200";
const kind = process.argv[3] ?? "desktop";
const ctx = await chromium.launchPersistentContext(`pipeline/work/test-profile-${kind}`, {
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"],
  ...(kind === "mobile" ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }),
});
const pg = ctx.pages()[0] ?? (await ctx.newPage());
pg.on("pageerror", (e) => console.log("pageerror", e.message));
const t0 = Date.now();
await pg.goto(url, { waitUntil: "load" });
await pg.waitForFunction(() => document.querySelector("canvas"), null, { timeout: 30000 });
console.log("canvas after", Date.now() - t0, "ms");
await pg.waitForTimeout(2500);
await pg.screenshot({ path: `private/shots/final-${kind}-0-hero.png` });
for (const [i, n] of [[1, "plan"], [2, "closet"], [3, "atelier"], [4, "lookbook"]]) {
  await pg.locator(".dot").nth(i).click();
  await pg.waitForTimeout(5000);
  await pg.screenshot({ path: `private/shots/final-${kind}-${i}-${n}.png` });
}
// frame rate in the Atelier
await pg.locator(".dot").nth(3).click();
await pg.waitForTimeout(3000);
const fps = await pg.evaluate(() => new Promise((res) => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < 3000) requestAnimationFrame(f); else res(Math.round((n * 1000) / (performance.now() - t))); }; requestAnimationFrame(f); }));
console.log("fps in the Atelier (headless):", fps);
await ctx.close();
