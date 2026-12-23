// Usage: node scripts/shoot.mjs <url> <outdir> <name> <progress> [desktop|mobile] [clip x,y,w,h]
import { chromium } from "playwright";
const [url, out, name, p, kind = "desktop", clip] = process.argv.slice(2);
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const vp = kind === "mobile" ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const pg = await b.newPage(vp);
pg.on("pageerror", (e) => console.log("pageerror", e.message));
await pg.goto(url, { waitUntil: "load" });
await pg.waitForTimeout(1500);
await pg.evaluate((p) => {
  const max = document.documentElement.scrollHeight - innerHeight;
  window.scrollTo(0, (max * p) / 4);
}, Number(p));
await pg.waitForTimeout(9000);
const opt = { path: `${out}/${name}.png` };
if (clip) { const [x, y, width, height] = clip.split(",").map(Number); opt.clip = { x, y, width, height }; }
await pg.screenshot(opt);
console.log("saved", opt.path);
await b.close();
