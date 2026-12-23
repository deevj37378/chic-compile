// Close-up and turned views of the Atelier figure, plus the default stop.
// node scripts/figure-shots.mjs <url> <outdir> [prefix]
import { chromium } from "playwright";
const [url = "http://localhost:3201", out = "screenshots/after", prefix = "figure"] = process.argv.slice(2);
const F = [11.2, 0.18, -3.0];
const facing = Math.atan2(7.95 - 11.2, -2.55 + 3.0);
const orbit = (deg, dist, camY, lookY, fov) => {
  const a = facing + (deg * Math.PI) / 180;
  return { pos: [F[0] + Math.sin(a) * dist, camY, F[2] + Math.cos(a) * dist], look: [F[0], lookY, F[2]], fov };
};
const views = {
  face: orbit(0, 1.1, 1.72, 1.66, 22),
  body: orbit(0, 3.2, 1.2, 1.0, 40),
  turn15: orbit(15, 3.2, 1.2, 1.0, 40),
  turn30: orbit(30, 3.2, 1.2, 1.0, 40),
  turn60: orbit(60, 3.2, 1.2, 1.0, 40),
  turn75: orbit(75, 3.2, 1.2, 1.0, 40),
  turn120: orbit(120, 3.2, 1.2, 1.0, 40),
  face30: orbit(30, 1.1, 1.72, 1.66, 22),
  turn22: orbit(22, 3.2, 1.2, 1.0, 40),
  default: null,
};
const only = process.env.ONLY?.split(",");
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--ignore-gpu-blocklist"] });
const pg = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
pg.on("pageerror", (e) => console.log("pageerror", e.message));
pg.on("console", (m) => m.type() === "error" && console.log("console", m.text().slice(0, 200)));
await pg.goto(url, { waitUntil: "load" });
await pg.waitForTimeout(1200);
await pg.evaluate(() => { const max = document.documentElement.scrollHeight - innerHeight; window.scrollTo(0, (max * 3) / 4); });
await pg.waitForTimeout(9000);
await pg.evaluate(() => document.querySelectorAll(".card,.dots,.brand").forEach((e) => (e.style.visibility = "hidden")));
for (const [name, v] of Object.entries(views)) {
  if (only && !only.includes(name)) continue;
  await pg.evaluate((v) => { if (v) window.__cam = v; else delete window.__cam; }, v);
  await pg.waitForTimeout(1600);
  await pg.screenshot({ path: `${out}/${prefix}-${name}.png` });
  console.log("saved", name);
}
await b.close();
