// A room file must never change without its name changing: every bake output in rooms/ must match
// the hash in its manifest name, and the published hashed copy must be the same bytes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DIR = "public/rooms";
const SRC = "rooms";
const m = JSON.parse(fs.readFileSync(path.join(DIR, "manifest.json"), "utf8")) as { files: Record<string, string>; meta: unknown; props: unknown };
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex").slice(0, 12);

test("every room file is listed in the manifest", () => {
  const files = fs.readdirSync(SRC).filter((f) => /\.(glb|webp)$/.test(f));
  assert.ok(files.length >= 4);
  for (const f of files) assert.ok(m.files[f], `${f} is not in public/rooms/manifest.json: run node scripts/rooms-manifest.mjs`);
});

test("each room file matches the hash in its name (changed files get new names)", () => {
  for (const [f, hashed] of Object.entries(m.files)) {
    const src = fs.readFileSync(path.join(SRC, f));
    const want = hashed.match(/\.([0-9a-f]{12})\.\w+$/)?.[1];
    assert.equal(sha(src), want, `${f} changed but its name did not: run node scripts/rooms-manifest.mjs`);
    assert.ok(fs.readFileSync(path.join(DIR, hashed)).equals(src), `${hashed} differs from ${f}`);
  }
});

test("props and meta in the manifest match their source files", () => {
  assert.deepEqual(m.props, JSON.parse(fs.readFileSync(path.join(SRC, "props.json"), "utf8")));
  assert.deepEqual(m.meta, JSON.parse(fs.readFileSync(path.join(SRC, "meta.json"), "utf8")));
});

test("the client never loads unhashed room files", () => {
  for (const f of ["src/components/Scene.tsx", "src/components/Props.tsx"]) {
    const s = fs.readFileSync(f, "utf8");
    assert.ok(!/["'`]\/rooms\/(?!manifest)[^"'`]*\.(glb|webp|json)/.test(s), `${f} loads a room file without the manifest`);
  }
});

test("hashed files are cached for a year and the manifest never", () => {
  const s = fs.readFileSync("next.config.ts", "utf8");
  assert.match(s, /\/rooms\/h\/:path\*[\s\S]*?max-age=31536000, immutable/);
  assert.match(s, /\/rooms\/manifest\.json[\s\S]*?no-store/);
});

test("only hashed room files and the manifest are published", () => {
  for (const f of fs.readdirSync(DIR)) assert.ok(f === "h" || f === "manifest.json", `public/rooms/${f} should not be published`);
});
