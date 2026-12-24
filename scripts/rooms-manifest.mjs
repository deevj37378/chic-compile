// Give every baked room file a content-hashed name, so a browser can never mix an old cached
// file with new ones. Run after every bake (blender/build_rooms.py runs it at the end):
//   node scripts/rooms-manifest.mjs
// Reads the bake output in rooms/ (not served), writes public/rooms/h/<name>.<hash>.<ext>
// (cached for a year) and public/rooms/manifest.json (never cached), and removes hashed files
// no longer listed. Only the hashed files and the manifest are published.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SRC = "rooms";
const DIR = "public/rooms";
const H = path.join(DIR, "h");
fs.mkdirSync(H, { recursive: true });
const files = {};
for (const f of fs.readdirSync(SRC).sort()) {
  if (!/\.(glb|webp)$/.test(f)) continue;
  const buf = fs.readFileSync(path.join(SRC, f));
  const hash = createHash("sha256").update(buf).digest("hex").slice(0, 12);
  const ext = path.extname(f);
  const name = `${path.basename(f, ext)}.${hash}${ext}`;
  if (!fs.existsSync(path.join(H, name))) fs.writeFileSync(path.join(H, name), buf);
  files[f] = `h/${name}`;
}
const read = (f, d) => (fs.existsSync(path.join(SRC, f)) ? JSON.parse(fs.readFileSync(path.join(SRC, f), "utf8")) : d);
const manifest = { files, meta: read("meta.json", {}), props: read("props.json", []) };
fs.writeFileSync(path.join(DIR, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");
const keep = new Set(Object.values(files).map((p) => path.basename(p)));
for (const f of fs.readdirSync(H)) if (!keep.has(f)) fs.unlinkSync(path.join(H, f));
console.log("rooms manifest:", Object.keys(files).length, "files");
