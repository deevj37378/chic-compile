// Capture each tour stop at desktop and phone sizes.
// Usage: node scripts/screenshots.mjs [url] [outDir] [stops e.g. 0,1,2,3,4 or 1.5]
import { chromium } from "playwright";
import fs from "node:fs";

const url = process.argv[2] ?? "http://localhost:3123";
const out = process.argv[3] ?? "screenshots";
const stops = (process.argv[4] ?? "0,1,2,3,4").split(",").map(Number);
fs.mkdirSync(out, { recursive: true });

const sizes = [
  { name: "desktop", width: 1440, height: 900, dpr: 1, mobile: false },
  { name: "mobile", width: 390, height: 844, dpr: 2, mobile: true },
];

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"],
});
for (const s of sizes) {
  const ctx = await browser.newContext({
    viewport: { width: s.width, height: s.height },
    deviceScaleFactor: s.dpr,
    isMobile: s.mobile,
    hasTouch: s.mobile,
  });
  const page = await ctx.newPage();
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForSelector(".loader.is-done", { timeout: 60000 });
  await page.waitForTimeout(1500);
  const t0 = Date.now();
  for (const st of stops) {
    if (Number.isInteger(st)) {
      await page.evaluate(() => {
        delete window.__freeze;
      });
      await page.locator(".dot").nth(st).click();
    } else {
      // in-between frames: freeze the tour at a fractional progress
      await page.evaluate((st) => {
        window.__freeze = st;
      }, st);
    }
    // let the scrub + snap settle and the splat / hi-res maps arrive
    await page.waitForTimeout(st >= 2.5 ? 6000 : 3500);
    await page.screenshot({ path: `${out}/${s.name}-${String(st).replace(".", "_")}.png` });
  }
  // rough frame rate at the current stop
  const fps = await page.evaluate(
    () =>
      new Promise((r) => {
        let n = 0;
        const t = performance.now();
        const f = () => (++n, performance.now() - t < 2000 ? requestAnimationFrame(f) : r((n * 1000) / (performance.now() - t)));
        requestAnimationFrame(f);
      }),
  );
  console.log(s.name, "fps≈", Math.round(fps), "time", Date.now() - t0, "ms");
  if (logs.length) console.log(logs.slice(0, 15).join("\n"));
  await ctx.close();
}
await browser.close();
