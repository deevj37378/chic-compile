// The Atelier at rest (Cycles still + live figure), per lighting mode.
// node scripts/shoot-atelier.mjs [url] [desktop|phone]
import { chromium } from "playwright";
const [url = "http://localhost:3200", kind = "desktop"] = process.argv.slice(2);
const phone = kind === "phone";
const ctx = await chromium.launchPersistentContext(`pipeline/work/test-profile-${phone ? "mobile" : "desktop"}`, { channel: "chrome", args: ["--use-angle=metal"], ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }) });
const pg = ctx.pages()[0] ?? (await ctx.newPage());
pg.on("pageerror", (e) => console.log("pageerror", e.message));
await pg.goto(url, { waitUntil: "load" });
await pg.waitForTimeout(1500);
await pg.locator(".dot").nth(3).click();
await pg.waitForTimeout(7000);
await pg.screenshot({ path: `private/shots/atelier-${kind}-panel.png` });
for (const m of ["Daylight", "Warm evening", "Office"]) {
  const more = pg.locator("details.more > summary");
  if ((await more.count()) && !(await pg.locator("details.more[open]").count())) await more.click();
  const b = pg.getByRole("radio", { name: m });
  if (await b.count()) await b.click();
  await pg.waitForTimeout(3500);
  if (phone) {
    const fold = pg.locator(".fold");
    if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
    await pg.waitForTimeout(800);
  }
  await pg.screenshot({ path: `private/shots/atelier-${kind}-${m.split(" ").at(-1).toLowerCase()}.png` });
  if (phone) await pg.locator(".fold").click();
}
await ctx.close();
