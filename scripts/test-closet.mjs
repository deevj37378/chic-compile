// End-to-end test of "Add clothes": consent, multi-file upload with real photos, wrong types,
// an oversized file, a 50-megapixel photo, editing, saving, persistence after reload, the 3D rail
// and deleting. Uses a persistent profile so the 115 MB cut-out model downloads only once.
//   node scripts/test-closet.mjs [url] [desktop|mobile]
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const url = process.argv[2] ?? "http://localhost:3201";
const kind = process.argv[3] ?? "desktop";
const out = "screenshots/after";
mkdirSync(out, { recursive: true });
const T = "test/fixtures/clothes", W = "pipeline/work/upload-tests";
let fail = 0;
const ok = (c, m) => { console.log(c ? "PASS" : "FAIL", m); if (!c) fail++; };
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);

const ctx = await chromium.launchPersistentContext(`pipeline/work/test-profile-${kind}`, {
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"],
  ...(kind === "mobile" ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }),
});
const pg = ctx.pages()[0] ?? (await ctx.newPage());
pg.on("pageerror", (e) => console.log("pageerror", e.message));
pg.on("console", (m) => m.type() === "error" && !/404|Failed to load resource/.test(m.text()) && console.log("console", m.text().slice(0, 240)));

// start clean
await pg.goto(url, { waitUntil: "load" });
await pg.evaluate(() => new Promise((r) => { const q = indexedDB.deleteDatabase("chic-compile"); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
await pg.reload({ waitUntil: "load" });
await pg.waitForTimeout(1500);
const toCloset = async () => {
  await pg.locator(".dot").nth(2).click();
  await pg.waitForTimeout(3500);
};
await toCloset();
await pg.screenshot({ path: `${out}/closet-${kind}-empty.png` });

// open the panel, first upload asks for consent
await pg.getByRole("button", { name: "Add clothes" }).click();
await pg.waitForSelector(".sheet");
await pg.getByRole("button", { name: "Choose photos" }).click();
await pg.waitForSelector(".consent");
ok(await pg.getByRole("button", { name: "Agree and continue" }).isDisabled(), "consent: cannot agree before ticking the box");
await pg.screenshot({ path: `${out}/closet-${kind}-consent.png` });
await pg.locator(".consent input[type=checkbox]").check();
await pg.getByRole("button", { name: "Agree and continue" }).click();
await pg.waitForSelector(".dropzone");

// several files at once: two real photos, a photo with no clothes, wrong types, an oversized file, HEIC
const files = [
  `${T}/outfit.jpg`,
  `${T}/jeff-sheldon-2014-11-18.jpg`,
  `${T}/clothes-hangers-on-railing.jpg`,
  `${W}/fake-photo.jpg`,
  `${W}/document.pdf`,
  `${W}/notes.txt`,
  `${W}/huge-scan.png`,
  `${W}/iphone-photo.heic`,
];
log("uploading " + files.length + " files");
await pg.locator(".dropzone input[type=file][multiple]").setInputFiles(files);
await pg.waitForFunction(() => document.querySelectorAll(".job").length >= 8 && [...document.querySelectorAll(".job")].every((j) => j.classList.contains("job-done") || j.classList.contains("job-error")), null, { timeout: 600000, polling: 1000 });
log("all processed");
const jobs = await pg.$$eval(".job", (els) => els.map((e) => ({ name: e.querySelector(".job-name").textContent, cls: e.className, step: e.querySelector(".job-step").textContent, note: e.querySelector(".job-note")?.textContent ?? "" })));
for (const j of jobs) console.log("   ", j.name.padEnd(28), j.step.padEnd(14), j.note.slice(0, 150));
const byName = (n) => jobs.find((j) => j.name === n);
ok(byName("fake-photo.jpg")?.cls.includes("job-error") && /not a photo/.test(byName("fake-photo.jpg").note), "text file named .jpg is refused as not a photo");
ok(byName("document.pdf")?.cls.includes("job-error"), "PDF is refused");
ok(byName("notes.txt")?.cls.includes("job-error"), "text file is refused");
ok(byName("huge-scan.png")?.cls.includes("job-error") && /MB/.test(byName("huge-scan.png").note), "97 MB file is refused with its size");
const heic = byName("iphone-photo.heic");
ok(heic && (heic.cls.includes("job-done") || /HEIC/.test(heic.note)), `HEIC is either read or explained (${heic?.step})`);
ok(/found/.test(byName("outfit.jpg")?.step ?? ""), "flat lay: garments found");
{
  const j = byName("jeff-sheldon-2014-11-18.jpg");
  const busy = /busy|too long|could not tag/.test(j?.note ?? "");
  ok(/found/.test(j?.step ?? "") || busy, busy ? "rack photo: Google busy, explained with a retry" : "rack photo: garments found");
  if (busy) console.log("    (Gemini was busy for the rack photo; the retry button is offered)");
}
ok(/No clothes found/.test(byName("clothes-hangers-on-railing.jpg")?.note ?? ""), "empty hangers: no clothes found, explained");

const drafts = await pg.$$eval(".draft", (els) => els.map((e) => ({ name: e.querySelector("input").value, type: e.querySelector("select").value, badge: e.querySelector(".badge").textContent, src: e.querySelector("img").naturalWidth })));
log(`${drafts.length} drafts`);
for (const d of drafts) console.log("   ", d.badge.padEnd(10), d.type.padEnd(9), d.name);
ok(drafts.length >= 4, "several drafts to review");
await pg.screenshot({ path: `${out}/closet-${kind}-review.png` });
await pg.locator(".review").evaluate((e) => e.scrollIntoView({ block: "start" }));
await pg.waitForTimeout(400);
await pg.screenshot({ path: `${out}/closet-${kind}-drafts.png` });
await pg.locator(".sheet").evaluate((e) => (e.scrollTop = 0));

// correct the first item, untick the no-clothes photo (the hand-tag draft)
const first = pg.locator(".draft").first();
await first.locator("input").first().fill("Breton striped tee");
await first.locator("select").selectOption("tshirt");
await first.locator("input[type=color]").evaluate((e) => { e.value = "#1d2a44"; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); });
const handIdx = drafts.findIndex((d) => d.badge === "Your tags");
if (handIdx >= 0) await pg.locator(".draft").nth(handIdx).getByLabel("Add to my closet").uncheck();
const keep = drafts.length - (handIdx >= 0 ? 1 : 0);
await pg.getByRole("button", { name: /^Save \d+ piece/ }).click();
await pg.waitForFunction(() => /added to your rail/.test(document.querySelector(".message")?.textContent ?? ""), null, { timeout: 30000 });
const savedCount = await pg.locator(".saved-list li").count();
ok(savedCount === keep, `saved ${savedCount} (expected ${keep})`);
ok((await pg.locator(".saved-name").first().inputValue()) === "Breton striped tee", "corrected name saved");

// the 50-megapixel photo on its own
log("uploading the 50-megapixel photo");
await pg.locator(".dropzone input[type=file][multiple]").setInputFiles([`${T}/hangers-in-a-clothes-store-full.jpg`]);
await pg.waitForFunction(() => [...document.querySelectorAll(".job")].every((j) => j.classList.contains("job-done") || j.classList.contains("job-error")), null, { timeout: 600000, polling: 1000 });
const big = await pg.$eval(".job", (e) => ({ cls: e.className, step: e.querySelector(".job-step").textContent, note: e.querySelector(".job-note")?.textContent ?? "" }));
ok(big.cls.includes("job-done"), `50 MP photo processed (${big.step} ${big.note.slice(0, 80)})`);
const bigDrafts = await pg.locator(".draft").count();
log(`50 MP photo gave ${bigDrafts} drafts`);
await pg.getByRole("button", { name: "Discard" }).click();

// close and look at the rail
await pg.getByRole("button", { name: "Close", exact: true }).click();
await pg.waitForTimeout(2500);
await pg.screenshot({ path: `${out}/closet-${kind}-rail.png` });

// survives a reload
await pg.reload({ waitUntil: "load" });
await pg.waitForTimeout(1500);
await toCloset();
await pg.waitForTimeout(2500);
const label = await pg.getByRole("button", { name: /My clothes/ }).textContent().catch(() => "");
ok(label === `My clothes (${savedCount})`, `after reload the card shows "${label}"`);
await pg.screenshot({ path: `${out}/closet-${kind}-rail-after-reload.png` });

// delete one
await pg.getByRole("button", { name: /My clothes/ }).click();
await pg.waitForSelector(".saved-list li");
const firstName = await pg.locator(".saved-name").first().inputValue();
await pg.getByRole("button", { name: `Delete ${firstName}` }).click();
await pg.waitForTimeout(800);
ok((await pg.locator(".saved-list li").count()) === savedCount - 1, `deleted "${firstName}"`);
await pg.screenshot({ path: `${out}/closet-${kind}-saved.png` });
await pg.getByRole("button", { name: "Close", exact: true }).click();
await pg.waitForTimeout(1500);

// keys move the camera again once the panel is closed, and not while it is open
await pg.keyboard.press("ArrowDown");
await pg.waitForTimeout(2500);
const p = await pg.evaluate(() => window.__tour?.p);
ok(Math.abs(p - 3) < 0.02, `ArrowDown after closing moves to the Atelier (p=${p})`);

await ctx.close();
log(fail ? `${fail} failed` : "all passed");
process.exit(fail ? 1 : 0);
