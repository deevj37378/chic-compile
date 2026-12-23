// Seed a closet (dev harness), open the wardrobe and the accessories cupboard, take screenshots.
// node scripts/shoot-wardrobe.mjs [url] [desktop|phone] [count]
import { chromium } from "playwright";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
const [url = "http://localhost:3200", kind = "desktop", count = "12"] = process.argv.slice(2);
const DIRS = ["private/clothes", "private/accessories"];
const pics = [];
const meta = { "beige-trousers": ["Beige pleated trousers", "trousers", "beige", "#c8b593"], "blue-dress": ["Blue wrap dress", "dress", "blue", "#3d5d99"], "dark-jeans": ["Dark blue jeans", "jeans", "dark blue", "#22314f"], "dusty-red-bomber": ["Dusty red bomber", "jacket", "dusty red", "#a5524a"], "grey-tshirt": ["Grey crew-neck T-shirt", "tshirt", "grey", "#8b8b8b"], "grey-wool-coat": ["Grey wool coat", "coat", "grey", "#7d7b78"], "navy-skirt": ["Navy A-line skirt", "skirt", "navy", "#1f2a44"], "navy-striped-jumper": ["Navy striped jumper", "sweater", "navy", "#26324f"], "navy-trousers": ["Navy trousers", "trousers", "navy", "#1d2639"], "olive-bomber": ["Olive bomber", "jacket", "olive", "#5c6142"], "striped-shirt": ["Striped shirt", "shirt", "blue and white", "#9fb3cf"], "white-zip-jacket": ["White zip jacket", "jacket", "white", "#ecebe6"], "tan-belt": ["Tan leather belt", "belt", "tan", "#a8743f"], "black-tote": ["Black leather tote", "bag", "black", "#1d1d1d"], "gold-hoops": ["Gold hoop earrings", "jewellery", "gold", "#c9a14a"], "steel-watch": ["Steel watch", "watch", "silver", "#9ea3a8"], "sunglasses": ["Tortoiseshell sunglasses", "sunglasses", "brown", "#5a3b22"], "silk-scarf": ["Silk scarf", "scarf", "rust", "#b0552b"] };
for (const d of DIRS) if (fs.existsSync(d)) for (const f of fs.readdirSync(d).filter((f) => /\.(jpe?g|png|webp)$/.test(f)).sort()) {
  const k = f.replace(/\.\w+$/, "");
  const m = meta[k];
  if (m) pics.push({ file: path.join(d, f), url: `http://localhost:3299/${encodeURIComponent(path.join(d, f))}`, name: m[0], type: m[1], colour: m[2], colourHex: m[3] });
}
const srv = http.createServer((q, r) => {
  const f = decodeURIComponent(q.url.slice(1));
  if (!pics.some((p) => p.file === f)) return r.writeHead(404).end();
  r.writeHead(200, { "access-control-allow-origin": "*" }).end(fs.readFileSync(f));
}).listen(3299);
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"] });
const phone = kind === "phone";
const ctx = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
const pg = await ctx.newPage();
pg.on("pageerror", (e) => console.log("pageerror", e.message));
await pg.goto(`${url}/dev/figure`);
await pg.waitForSelector("body[data-ready='1']");
const n = await pg.evaluate(([p, c]) => window.__seedCloset(p, c), [pics.map(({ file, ...x }) => x), Number(count)]);
console.log("seeded", n, "from", pics.length, "pictures");
await pg.goto(url, { waitUntil: "load" });
await pg.waitForTimeout(1500);
await pg.locator(".dot").nth(2).click();
await pg.waitForTimeout(4000);
await pg.screenshot({ path: `private/shots/wardrobe-${kind}-0-closed.png` });
const t0 = Date.now();
await pg.getByRole("button", { name: "Open your wardrobe" }).first().click();
await pg.waitForTimeout(450);
await pg.screenshot({ path: `private/shots/wardrobe-${kind}-1-opening.png` });
await pg.locator(".product-grid").first().waitFor({ timeout: 10000 });
console.log("grid shown after", Date.now() - t0, "ms");
await pg.waitForTimeout(800);
await pg.screenshot({ path: `private/shots/wardrobe-${kind}-2-grid-${count}.png` });
await pg.keyboard.press("Escape");
await pg.waitForTimeout(1500);
await pg.getByRole("button", { name: "Open your accessories" }).first().click();
await pg.locator(".sheet").first().waitFor();
await pg.waitForTimeout(1500);
await pg.screenshot({ path: `private/shots/wardrobe-${kind}-3-accessories.png` });
await b.close();
srv.close();
