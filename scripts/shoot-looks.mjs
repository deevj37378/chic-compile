// The Lookbook panel and the week planner, in an existing test profile.
// node scripts/shoot-looks.mjs [url] [desktop|phone]
import { chromium } from "playwright";
const [url = "http://localhost:3200", kind = "desktop"] = process.argv.slice(2);
const phone = kind === "phone";
const ctx = await chromium.launchPersistentContext(`pipeline/work/test-profile-${phone ? "mobile" : "desktop"}`, { channel: "chrome", args: ["--use-angle=metal"], ...(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } }) });
const pg = ctx.pages()[0] ?? (await ctx.newPage());
pg.on("pageerror", (e) => console.log("pageerror", e.message));
await pg.goto(url, { waitUntil: "load" });
await pg.waitForTimeout(1500);
await pg.locator(".dot").nth(4).click();
await pg.waitForTimeout(4500);
await pg.screenshot({ path: `private/shots/looks-${kind}-0-room.png` });
await pg.getByRole("button", { name: /^Saved looks/ }).first().click();
await pg.waitForTimeout(1500);
await pg.screenshot({ path: `private/shots/looks-${kind}-1-saved.png` });
await pg.keyboard.press("Escape");
await pg.waitForTimeout(800);
await pg.getByRole("button", { name: "Week planner" }).first().click();
await pg.waitForTimeout(1500);
await pg.screenshot({ path: `private/shots/looks-${kind}-2-week.png` });
await ctx.close();
