// Checks: the camera stops where scrolling stops (no snap or drift), dots and keys glide to rooms.
import { chromium } from "playwright";
const url = process.argv[2] ?? "http://localhost:3201";
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--ignore-gpu-blocklist"] });
let fail = 0;
const ok = (c, m) => { console.log(c ? "PASS" : "FAIL", m); if (!c) fail++; };
for (const kind of ["desktop", "mobile"]) {
  const pg = await b.newPage(kind === "mobile" ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
  await pg.goto(url, { waitUntil: "load" });
  await pg.waitForTimeout(2000);
  const state = () => pg.evaluate(() => ({ y: Math.round(scrollY), p: +window.__tour.p.toFixed(3), card: +(document.querySelector(".card") ? getComputedStyle(document.querySelector(".card")).opacity : 0), title: document.querySelector(".card h2")?.textContent }));
  // scroll part way between closet (2) and atelier (3)
  await pg.evaluate(() => { const max = document.documentElement.scrollHeight - innerHeight; window.scrollTo(0, max * 2.3 / 4); });
  await pg.waitForTimeout(700);
  const a = await state();
  await pg.waitForTimeout(2500);
  const c = await state();
  ok(Math.abs(a.p - 2.3) < 0.02 && Math.abs(c.p - a.p) < 0.002 && a.y === c.y, `${kind}: stops at 2.3 and stays (0.7s p=${a.p}, 3.2s p=${c.p}, y ${a.y}->${c.y})`);
  ok(c.card > 0.99, `${kind}: card readable when parked at 2.3 (opacity ${c.card})`);
  await pg.evaluate(() => { const max = document.documentElement.scrollHeight - innerHeight; window.scrollTo(0, max * 2.48 / 4); });
  await pg.waitForTimeout(800);
  const h = await state();
  ok(h.card > 0.99, `${kind}: card readable at 2.48 (${h.title}, opacity ${h.card})`);
  // smoothing time: after a jump, how long until p settles
  await pg.evaluate(() => { const max = document.documentElement.scrollHeight - innerHeight; window.scrollTo(0, max * 1 / 4); });
  const t0 = Date.now(); let settled = 0;
  for (let i = 0; i < 60; i++) { await pg.waitForTimeout(25); const s = await state(); if (Math.abs(s.p - 1) < 0.01) { settled = Date.now() - t0; break; } }
  ok(settled > 0 && settled < 700, `${kind}: catches up after a jump in ${settled} ms`);
  // arrow key from 1 -> glides to 2
  await pg.waitForTimeout(500);
  if (kind === "desktop") {
    await pg.keyboard.press("ArrowDown");
    await pg.waitForTimeout(2500);
    const k = await state();
    ok(Math.abs(k.p - 2) < 0.01, `${kind}: ArrowDown lands on room 2 (p=${k.p})`);
    await pg.evaluate(() => { const max = document.documentElement.scrollHeight - innerHeight; window.scrollTo(0, max * 2.3 / 4); });
    await pg.waitForTimeout(800);
    await pg.keyboard.press("ArrowDown");
    await pg.waitForTimeout(2500);
    ok(Math.abs((await state()).p - 3) < 0.01, `${kind}: ArrowDown from 2.3 lands on room 3`);
    await pg.keyboard.press("ArrowUp");
    await pg.waitForTimeout(2500);
    ok(Math.abs((await state()).p - 2) < 0.01, `${kind}: ArrowUp lands on room 2`);
  }
  // dot click
  await pg.locator(".dot").nth(4).click();
  await pg.waitForTimeout(3000);
  ok(Math.abs((await state()).p - 4) < 0.01, `${kind}: dot click glides to the Lookbook`);
  // wheel / touch: small gesture should move a little and stay
  if (kind === "desktop") {
    await pg.mouse.move(700, 400);
    await pg.evaluate(() => { const max = document.documentElement.scrollHeight - innerHeight; window.scrollTo(0, max * 2 / 4); });
    await pg.waitForTimeout(1000);
    for (let i = 0; i < 5; i++) { await pg.mouse.wheel(0, 30); await pg.waitForTimeout(16); }
    await pg.waitForTimeout(600);
    const w1 = await state(); await pg.waitForTimeout(2000); const w2 = await state();
    ok(w1.p > 2.02 && w1.p < 2.3 && Math.abs(w2.p - w1.p) < 0.002, `${kind}: small wheel gesture moves a bit and stays (p ${w1.p} -> ${w2.p})`);
  }
  await pg.close();
}
await b.close();
process.exit(fail ? 1 : 0);
