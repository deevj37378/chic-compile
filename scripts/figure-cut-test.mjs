// Run the figure cut-out on every picture in a folder and save the cut-outs, composited on a
// light and a dark backdrop next to the original, plus a JSON report.
// node scripts/figure-cut-test.mjs <in dir> <out dir> [base url]
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import sharp from "sharp";
const [inDir = "private/figure-tests/in", outDir = "private/figure-tests/out", base = "http://localhost:3200"] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
// serve the private pictures on a side port so they never enter /public
const files = fs.readdirSync(inDir).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort();
const srv = http.createServer((q, r) => {
  const f = path.join(inDir, decodeURIComponent(q.url.slice(1)));
  if (!files.includes(path.basename(f))) return r.writeHead(404).end();
  r.writeHead(200, { "access-control-allow-origin": "*", "content-type": "image/png" }).end(fs.readFileSync(f));
}).listen(3299);
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"] });
const pg = await b.newPage();
pg.on("pageerror", (e) => console.log("pageerror", e.message));
await pg.goto(`${base}/dev/figure`);
await pg.waitForSelector("body[data-ready='1']", { timeout: 120000 });
const report = [];
for (const f of files) {
  const r = await pg.evaluate((u) => window.__cut(u), `http://localhost:3299/${encodeURIComponent(f)}`);
  const cut = Buffer.from(r.png, "base64");
  const name = f.replace(/\.\w+$/, "");
  fs.writeFileSync(`${outDir}/${name}-cut.png`, cut);
  const H = 900;
  const orig = await sharp(path.join(inDir, f)).resize({ height: H }).png().toBuffer();
  const ow = (await sharp(orig).metadata()).width;
  const cw = Math.round((r.width * H) / r.height);
  const cr = await sharp(cut).resize({ height: H }).png().toBuffer();
  const panel = (bg) => sharp({ create: { width: cw + 40, height: H, channels: 4, background: bg } }).composite([{ input: cr, left: 20, top: 0 }]).png().toBuffer();
  const [light, dark] = await Promise.all([panel("#efe9df"), panel("#3a3f47")]);
  await sharp({ create: { width: ow + 2 * (cw + 40), height: H, channels: 4, background: "#ffffff" } })
    .composite([{ input: orig, left: 0, top: 0 }, { input: light, left: ow, top: 0 }, { input: dark, left: ow + cw + 40, top: 0 }])
    .jpeg({ quality: 85 }).toFile(`${outDir}/${name}-compare.jpg`);
  const old = await pg.evaluate((u) => window.__cutOld(u), `http://localhost:3299/${encodeURIComponent(f)}`);
  if (old) {
    const ob = await sharp(Buffer.from(old, "base64")).resize({ height: H }).png().toBuffer();
    const om = await sharp(ob).metadata();
    await sharp({ create: { width: om.width + 40, height: H, channels: 4, background: "#3a3f47" } }).composite([{ input: ob, left: 20, top: 0 }]).jpeg({ quality: 85 }).toFile(`${outDir}/${name}-before.jpg`);
  }
  const { png, ...rest } = r;
  report.push({ file: f, ...rest });
  console.log(f, r.ms + "ms", r.method, r.width + "x" + r.height, JSON.stringify(r.quality));
}
fs.writeFileSync(`${outDir}/report.json`, JSON.stringify(report, null, 1));
await b.close();
srv.close();
