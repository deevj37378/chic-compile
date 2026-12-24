// Accessibility scan (axe-core) of every room and the main panels.
// node scripts/a11y.mjs [url]
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
const url = process.argv[2] ?? "http://localhost:3200";
const axe = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
const ctx = await chromium.launchPersistentContext("pipeline/work/test-profile-desktop", { channel: "chrome", args: ["--use-angle=metal"], viewport: { width: 1440, height: 900 } });
const pg = ctx.pages()[0] ?? (await ctx.newPage());
await pg.goto(url, { waitUntil: "load" });
await pg.waitForTimeout(2000);
const scan = async (name) => {
  await pg.addScriptTag({ content: axe });
  const r = await pg.evaluate(async () => {
    const res = await window.axe.run(document, { resultTypes: ["violations"] });
    return res.violations.map((v) => `${v.impact} ${v.id}: ${v.nodes.length} × ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  });
  console.log(`\n# ${name}: ${r.length} problems`);
  r.forEach((x) => console.log("  " + x));
};
for (let i = 0; i < 5; i++) {
  await pg.locator(".dot").nth(i).click();
  await pg.waitForTimeout(3500);
  await scan(`room ${i}`);
}
const panels = [
  ["closet", () => pg.locator("#caption-clothes, .card-closet .btn-primary").first().click()],
  ["looks", async () => (await pg.locator(".dot").nth(4).click(), await pg.waitForTimeout(3000), await pg.getByRole("button", { name: /^Saved looks/ }).first().click())],
  ["data", () => pg.getByRole("button", { name: "Settings, memory and your data" }).click()],
  ["people", () => pg.getByRole("button", { name: /Your photo|Add your photo/ }).first().click()],
  ["stylist", () => pg.getByRole("button", { name: "Ask the stylist" }).last().click()],
];
for (const [name, open] of panels) {
  if (name === "closet") {
    await pg.locator(".dot").nth(2).click();
    await pg.waitForTimeout(3000);
  }
  try {
    await open();
    await pg.waitForTimeout(1500);
    await scan(`panel ${name}`);
  } catch (e) {
    console.log(`# panel ${name}: could not open (${e.message.split("\n")[0]})`);
  }
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(900);
}
await ctx.close();
