// Realism test: real Clothsy try-ons, saved to private/realism/. Run with:
//   node --env-file=.env.local scripts/realism/clothsy-outfit.mjs <person> <out-prefix> <garment1> [garment2 ...]
// Each garment is applied to the previous result (layering). Spends one credit per garment.
import { Clothsy, friendlyMessage } from "clothsy-ai";
import fs from "node:fs";
import path from "node:path";

const [person, prefix, ...garments] = process.argv.slice(2);
if (!person || !garments.length) throw new Error("usage: person prefix garment...");
const out = path.resolve("private/realism");
fs.mkdirSync(out, { recursive: true });
const c = new Clothsy();
const credits = await c.account.credits();
console.log("credits before:", JSON.stringify(credits));
const log = [];
let personId = (await c.images.upload(fs.readFileSync(person), { filename: "person.jpg", contentType: "image/jpeg" })).id;
for (let i = 0; i < garments.length; i++) {
  const g = garments[i];
  const t0 = Date.now();
  const gid = (await c.images.upload(fs.readFileSync(g), { filename: path.basename(g), contentType: g.endsWith(".png") ? "image/png" : "image/jpeg" })).id;
  const t1 = Date.now();
  try {
    const job = await c.tryons.create({ person: { imageId: personId }, garment: { imageId: gid }, title: path.basename(g), consent: true });
    const done = await c.tryons.waitFor(job.id, { intervalMs: 2000, onStatus: (s) => process.stdout.write(s.status[0]) });
    const t2 = Date.now();
    const res = await fetch(done.resultUrl);
    const buf = Buffer.from(await res.arrayBuffer());
    const t3 = Date.now();
    const ext = (res.headers.get("content-type") || "").includes("png") ? "png" : "jpg";
    const file = path.join(out, `${prefix}-step${i + 1}.${ext}`);
    fs.writeFileSync(file, buf);
    log.push({ garment: path.basename(g), uploadMs: t1 - t0, tryonMs: t2 - t1, downloadMs: t3 - t2, bytes: buf.length, file: path.basename(file) });
    console.log("\n", log.at(-1));
    // layer: next garment goes on this result
    personId = (await c.images.upload(buf, { filename: "step.jpg", contentType: ext === "png" ? "image/png" : "image/jpeg" })).id;
  } catch (e) {
    console.log("\nFAILED", path.basename(g), e.code, e.status, e.message);
    log.push({ garment: path.basename(g), error: e.code });
    break;
  }
}
fs.writeFileSync(path.join(out, `${prefix}-log.json`), JSON.stringify(log, null, 2));
console.log("credits after:", JSON.stringify(await c.account.credits()));
