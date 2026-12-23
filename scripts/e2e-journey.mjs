// End-to-end journey in a real browser with real services.
//   node scripts/e2e-journey.mjs [url] [desktop|mobile] [phase: setup|tryon|stylist|all]
// Screenshots go to private/shots/ (git-ignored: they may contain people's photos).
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const url = process.argv[2] ?? "http://localhost:3200";
const kind = process.argv[3] ?? "desktop";
const phase = process.argv[4] ?? "setup";
const out = "private/shots";
mkdirSync(out, { recursive: true });
let fail = 0;
const ok = (c, m) => { console.log(c ? "PASS" : "FAIL", m); if (!c) fail++; };
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);

const ctx = await chromium.launchPersistentContext(`pipeline/work/test-profile-${kind}`, {
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", "--use-fake-ui-for-media-stream"],
  ...(kind === "mobile" ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }),
});
const pg = ctx.pages()[0] ?? (await ctx.newPage());
pg.on("pageerror", (e) => console.log("pageerror", e.message));
pg.on("console", (m) => m.type() === "error" && !/404|Failed to load resource/.test(m.text()) && console.log("console", m.text().slice(0, 300)));
const shot = (n) => pg.screenshot({ path: `${out}/${kind}-${n}.png` });
const room = async (i) => { await pg.locator(".dot").nth(i).click(); await pg.waitForTimeout(3500); };

await pg.goto(url, { waitUntil: "load" });
if (phase === "setup" || phase === "all") {
  await pg.evaluate(() => new Promise((r) => { const q = indexedDB.deleteDatabase("chic-compile"); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
  await pg.reload({ waitUntil: "load" });
  await pg.waitForTimeout(2500);
  await shot("00-hero");
  await room(1);
  await shot("01-plan-onboarding");
  // your photo: consent, then the sample model through the real check
  await pg.locator(".onboard button").first().click();
  await pg.waitForTimeout(600);
  await shot("02-photo-consent");
  await pg.getByRole("button", { name: "Use the sample model" }).first().click();
  await pg.waitForSelector(".people-grid li", { timeout: 90000 }).catch(() => {});
  await pg.waitForTimeout(1000);
  await shot("03-photo-checked");
  ok(await pg.locator(".people-grid li").count() === 1, "sample model saved after a real photo check");
  const result = await pg.locator(".check-result").innerText().catch(() => "");
  log("check: " + result.replace(/\n/g, " | ").slice(0, 300));
  await pg.keyboard.press("Escape");
  // clothes: four real photos, one piece each
  await room(2);
  await shot("04-closet-empty");
  await pg.getByRole("button", { name: /Add clothes/ }).first().click();
  await pg.waitForTimeout(500);
  await pg.getByRole("button", { name: /^Add clothes$/ }).last().click().catch(() => {});
  await pg.waitForTimeout(500);
  const files = ["dark-jeans", "striped-shirt", "blue-dress", "olive-bomber", "beige-trousers", "grey-tshirt"].map((f) => `private/clothes/${f}.jpg`);
  const chooser = pg.waitForEvent("filechooser");
  await pg.getByRole("button", { name: "Choose photos" }).click();
  await pg.waitForTimeout(400);
  if (await pg.locator(".consent").count()) {
    await shot("05-closet-consent");
    await pg.locator(".consent input[type=checkbox]").check();
    await pg.getByRole("button", { name: "Agree and continue" }).click();
    await pg.getByRole("button", { name: "Choose photos" }).click();
  }
  const fc = await chooser;
  const tUp = Date.now();
  await fc.setFiles(files);
  await pg.waitForFunction((n) => document.querySelectorAll(".draft").length >= n && !document.querySelector(".job-tagging, .job-cutting, .job-reading, .job-waiting"), files.length, { timeout: 240000 }).catch(() => {});
  log(`tagging + cut-outs for ${files.length} photos: ${((Date.now() - tUp) / 1000).toFixed(1)} s`);
  log("timing line: " + (await pg.locator(".timing").innerText().catch(() => "")));
  await shot("06-closet-review");
  const names = await pg.locator(".draft input[placeholder^='e.g. Rust']").evaluateAll((els) => els.map((e) => e.value));
  log("tags: " + names.join(", "));
  await pg.getByRole("button", { name: /^Save \d+/ }).click();
  await pg.waitForTimeout(1500);
  await shot("07-closet-saved");
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(2500);
  await shot("08-closet-rail");
  await room(3);
  await pg.waitForTimeout(4000);
  await shot("09-atelier-person");
}

if (phase === "tryon" || phase === "all") {
  await room(3);
  await pg.waitForTimeout(3000);
  await pg.getByRole("button", { name: /Pick clothes to try on|Change the outfit/ }).click();
  await pg.waitForTimeout(500);
  const picks = pg.locator(".pick");
  const labels = await picks.allInnerTexts();
  log("pickable: " + labels.join(", "));
  const want = (process.env.PICK ?? "jeans,shirt").split(",");
  for (const w of want) {
    const i = labels.findIndex((l) => l.toLowerCase().includes(w));
    if (i >= 0) await picks.nth(i).click();
  }
  pg.on("dialog", (d) => d.accept());
  const tStart = Date.now();
  await pg.getByRole("button", { name: /^Try on/ }).click();
  // wait for this run's first layer: the status says "Layer 1 …" once it is on screen
  await pg.waitForFunction(() => /Layer \d+ (ready|reused)|^(Ready|Finished)/.test((document.querySelector(".status")?.textContent ?? "").trim()), null, { timeout: 120000 }).catch(() => {});
  log(`first image on screen after ${((Date.now() - tStart) / 1000).toFixed(1)} s`);
  await pg.waitForTimeout(2500);
  await shot("10-atelier-first-layer");
  await pg.waitForFunction(() => /^(Ready|Finished)|could not|out of|error/i.test((document.querySelector(".status")?.textContent ?? "").trim()) && !document.querySelector(".layer-working"), null, { timeout: 240000 }).catch(() => {});
  await pg.waitForTimeout(6000);
  log("status: " + (await pg.locator(".status").innerText().catch(() => "")));
  log("metrics: " + (await pg.locator(".metrics").innerText().catch(() => "")).replace(/\n/g, " "));
  await shot("11-atelier-outfit");
  await pg.getByRole("button", { name: /Save look/ }).click().catch(() => {});
  await pg.waitForTimeout(800);
  await room(4);
  await pg.waitForTimeout(3000);
  await shot("12-lookbook");
}

if (phase === "turn") {
  await room(3);
  await pg.waitForTimeout(4000);
  const btn = pg.getByRole("button", { name: /Make it turn/ });
  const already = (await pg.locator("#turn").count()) === 1;
  ok(already || (await btn.count()) === 1, already ? "turning views reused from the cache after a reload" : "turn button shown for the try-on on screen");
  const tT = Date.now();
  if (!already) await btn.click();
  await pg.waitForTimeout(3000);
  await shot("13-turn-working");
  await pg.waitForSelector("#turn", { timeout: 600000 }).catch(() => {});
  log(`turning views ready after ${((Date.now() - tT) / 1000).toFixed(0)} s`);
  ok(await pg.locator("#turn").count() === 1, "turn slider appears once the views exist");
  for (const deg of [-90, -45, 45, 90]) {
    await pg.locator("#turn").fill(String(deg));
    await pg.waitForTimeout(1200);
    await shot(`14-turn-${deg}`);
  }
  await pg.locator("#turn").fill("0");
  // keyboard turning
  await pg.locator("canvas").first().click({ position: { x: 720, y: 450 } }).catch(() => {});
  await pg.keyboard.press("ArrowRight");
  await pg.waitForTimeout(800);
  log("turn after ArrowRight: " + (await pg.locator("#turn").inputValue()));
}

if (phase === "stylist") {
  // a real need, typed. Each message waits for the stylist to finish.
  const asks = (process.env.ASKS ?? "I have a job interview on Friday in Mumbai and it might rain. What should I wear?").split("|");
  await room(Number(process.env.ROOM ?? 3));
  await pg.locator(".stylist-bar .btn-pill").click();
  pg.on("dialog", (d) => d.accept());
  let n = 0;
  for (const ask of asks) {
    n++;
    const before = await pg.locator(".msg-stylist").count();
    const t = Date.now();
    await pg.locator("#stylist-text").fill(ask);
    await pg.locator("#stylist-text").press("Enter");
    for (let k = 0; k < 4; k++) {
      await pg.waitForFunction((b) => document.querySelector(".ask") || (document.querySelectorAll(".msg-stylist").length > b && !document.querySelector(".msg-progress")), before, { timeout: 240000 }).catch(() => {});
      if (!(await pg.locator(".ask .btn-primary").count())) break;
      // it asks before spending a try-on: say yes (or no when NO_TRYON is set)
      log("  it asked: " + (await pg.locator(".ask p").innerText()));
      await pg.locator(process.env.NO_TRYON ? ".ask .btn:not(.btn-primary)" : ".ask .btn-primary").click();
    }
    await pg.waitForTimeout(1500);
    const said = await pg.locator(".msg-stylist").allInnerTexts();
    const opts = await pg.locator(".option-card .option-title").allInnerTexts();
    log(`ASK ${n} (${((Date.now() - t) / 1000).toFixed(1)} s): ${ask}`);
    log(`  options: ${opts.slice(-3).join(" | ")}`);
    log(`  said: ${said.slice(before).join(" / ").replace(/\n/g, " ").slice(0, 700)}`);
    await shot(`20-stylist-${n}`);
  }
  const tools = await pg.locator(".msg-system, .msg-progress").allInnerTexts();
  log("system lines: " + tools.join(" / ").slice(0, 500));
}

console.log(fail ? `${fail} FAILED` : "ALL PASSED");
await ctx.close();
