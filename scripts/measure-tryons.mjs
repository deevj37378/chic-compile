// Real, timed try-ons through the app in a real browser. SPENDS CLOTHSY CREDITS (15).
//   node scripts/measure-tryons.mjs [url] [outDir]
// Needs a server that allows try-ons without a code, e.g. LIMIT_TRYON_VISITOR=30 LIMIT_TRYON_IP=30 LIMIT_TRYON_SITE=30.
// Writes results.json and every layer's picture to outDir (default private/measure).
import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [url = "http://localhost:3300", out = "private/measure"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const MAX_STARTS = Number(process.env.MAX ?? 15);
const ALL = [["navy-trousers", "striped-shirt", "grey-wool-coat"], ["beige-trousers", "grey-tshirt", "olive-bomber"], ["blue-dress"], ["dark-jeans", "navy-striped-jumper", "white-zip-jacket"], ["navy-skirt", "striped-shirt", "dusty-red-bomber"], ["dark-jeans", "grey-tshirt"], ["navy-trousers", "navy-striped-jumper"]];
// ONLY=1,7 runs just those outfits
const OUTFITS = process.env.ONLY ? process.env.ONLY.split(",").map((i) => ALL[i - 1]) : ALL;
const files = [...new Set(OUTFITS.flat())];
const dir = mkdtempSync(join(tmpdir(), "cc-measure-"));
const ctx = await chromium.launchPersistentContext(dir, { channel: "chrome", headless: true, args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"], viewport: { width: 1440, height: 900 } });
const pg = ctx.pages()[0];
pg.on("pageerror", (e) => console.log("pageerror", e.message));
pg.on("dialog", (d) => d.accept());
let starts = 0;
await pg.route("**/api/tryon/start", (r) => (++starts > MAX_STARTS ? r.abort() : r.continue()));
const t00 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t00) / 1000).toFixed(0)}s] ${m}`);
await pg.goto(url);
await pg.locator(".loader.is-done").waitFor({ state: "attached", timeout: 90000 });
await pg.locator("button.you").click();
await pg.locator(".consent input[type=checkbox]").nth(0).check();
await pg.locator(".consent input[type=checkbox]").nth(1).check();
await pg.getByRole("button", { name: "Agree", exact: true }).click();
await pg.getByRole("button", { name: "Use the sample model" }).first().click();
await pg.locator(".figure-preview img").waitFor({ timeout: 150000 });
await pg.locator(".figure-preview").getByRole("button", { name: "Use this" }).first().click();
await pg.waitForTimeout(800);
await pg.keyboard.press("Escape");
log("sample model ready");
await pg.getByRole("button", { name: "Go to Closet" }).click();
await pg.waitForTimeout(3500);
await pg.locator(".card-closet").getByRole("button", { name: "Add clothes" }).click();
await pg.locator(".add-clothes input[type=file][multiple]").setInputFiles(files.map((f) => `private/clothes/${f}.jpg`));
await pg.locator(".add-clothes .consent input[type=checkbox]").check();
await pg.getByRole("button", { name: "Agree and continue" }).click();
await pg.waitForFunction((n) => { const j = [...document.querySelectorAll(".jobs .job")]; return j.length >= n && j.every((x) => /job-(done|error)/.test(x.className)); }, files.length, { timeout: 240000 });
await pg.getByRole("button", { name: /^Save \d+ piece/ }).click();
await pg.waitForTimeout(2500);
await pg.keyboard.press("Escape");
const db = (fn, arg) => pg.evaluate(fn, arg);
const names = await db(async () => {
  const d = await new Promise((r, j) => { const q = indexedDB.open("chic-compile"); q.onsuccess = () => r(q.result); q.onerror = j; });
  const g = await new Promise((r) => { const q = d.transaction("garments").objectStore("garments").getAll(); q.onsuccess = () => r(q.result); });
  return g.map((x) => ({ id: x.id, name: x.name, type: x.type, colour: x.colour, source: x.sourceName ?? x.fileName ?? null, keys: Object.keys(x).join() }));
});
log(`closet: ${names.map((n) => `${n.name} [${n.type}]`).join(", ")}`);
writeFileSync(join(out, "garments.json"), JSON.stringify(names, null, 1));
const pickFor = { "navy-trousers": ["trousers", "navy|blue"], "beige-trousers": ["trousers", "beige|khaki|tan|camel|cream|brown"], "dark-jeans": ["jeans", "."], "navy-skirt": ["skirt", "."], "blue-dress": ["dress", "."], "striped-shirt": ["shirt", "strip"], "grey-tshirt": ["t-?shirt|tshirt|tee", "gr[ea]y|charcoal"], "navy-striped-jumper": ["sweater|jumper|knit|pullover", "."], "grey-wool-coat": ["coat", "."], "olive-bomber": ["jacket|bomber", "olive|green|khaki"], "white-zip-jacket": ["jacket|hoodie|sweatshirt|cardigan|zip", "white|cream|ivory|off"], "dusty-red-bomber": ["jacket|bomber", "red|burgundy|rust|maroon|pink|rose"] };
const idOf = (f) => { const [t, c] = pickFor[f]; const m = names.find((n) => new RegExp(t, "i").test(`${n.type} ${n.name}`) && new RegExp(c, "i").test(`${n.colour} ${n.name}`) && !(t === "shirt" && /t-?shirt/i.test(n.type + n.name))); if (!m) log(`no match for ${f}`); return m; };
await pg.getByRole("button", { name: "Go to Atelier" }).click();
await pg.waitForTimeout(4000);
const results = [];
for (const o of OUTFITS) try {
  const want = o.map(idOf);
  if (want.some((w) => !w)) { results.push({ outfit: o, error: "not found in closet" }); continue; }
  await pg.getByRole("button", { name: /Pick clothes to try on|Change outfit/ }).click();
  while (await pg.locator(".pick.is-on").count()) await pg.locator(".pick.is-on").first().click();
  for (const w of want) await pg.locator(".pick").filter({ hasText: w.name }).first().click();
  await pg.waitForTimeout(3000); // a person looks at their choice before pressing the button
  await pg.getByRole("button", { name: /^Try on/ }).click();
  const end = Date.now() + 200000;
  let bad = 0;
  while (Date.now() < end) {
    await pg.waitForTimeout(300);
    const keep = pg.getByRole("button", { name: "Keep it and continue" });
    if (await keep.count()) { bad++; await keep.click(); continue; }
    if (await pg.locator(".status-done, .status-error, .status-cancelled").count()) break;
  }
  const m = (await pg.locator(".metrics").first().evaluate((d) => [...d.children].map((x) => `${x.querySelector("dt")?.textContent}: ${x.querySelector("dd")?.textContent}`).join(", ")).catch(() => "")).replace(/\s+/g, " ");
  const st = (await pg.locator(".status").first().innerText().catch(() => "")).trim();
  results.push({ outfit: o, metrics: m, status: st, notRight: bad });
  log(`${o.join(" + ")}: ${st} | ${m}${bad ? ` | ${bad} layer(s) flagged` : ""}`);
} catch (e) {
  log(`${o.join(" + ")}: ${String(e).slice(0, 200)}`);
  results.push({ outfit: o, error: String(e).slice(0, 200) });
}
const steps = await db(async () => {
  const d = await new Promise((r) => { const q = indexedDB.open("chic-compile"); q.onsuccess = () => r(q.result); });
  const all = (s) => new Promise((r) => { const q = d.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
  const g = new Map((await all("garments")).map((x) => [x.id, x]));
  const u = (b) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result.split(",")[1]); f.readAsDataURL(b); });
  return Promise.all((await all("tryons")).sort((a, b) => a.createdAt - b.createdAt).map(async (s) => ({ garment: g.get(s.garmentId)?.name, key: s.key, base: s.base, type: s.contentType, size: [s.width, s.height], ...s.timings, score: s.check?.score, pass: s.check?.pass, issues: s.check?.issues, checkMs: s.check?.ms, img: await u(s.image) })));
});
steps.forEach((s, i) => { const f = `${String(i + 1).padStart(2, "0")}-${s.garment.replace(/\W+/g, "-").toLowerCase()}.${s.type.includes("png") ? "png" : "jpg"}`; writeFileSync(join(out, f), Buffer.from(s.img, "base64")); delete s.img; s.file = f; });
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const ms = steps.map((s) => s.engineMs);
const sum = { date: new Date().toISOString(), url, tryons: steps.length, starts, layerMedianS: med(ms) / 1000, layerMinS: Math.min(...ms) / 1000, layerMaxS: Math.max(...ms) / 1000, scoreMedian: med(steps.filter((s) => s.score !== undefined).map((s) => s.score)), passed: steps.filter((s) => s.pass).length, checked: steps.filter((s) => s.score !== undefined).length };
writeFileSync(join(out, "results.json"), JSON.stringify({ summary: sum, outfits: results, steps }, null, 1));
console.log(JSON.stringify(sum));
await ctx.close();
rmSync(dir, { recursive: true, force: true });
