// Old-then-new in one browser profile: visit, change a room file and re-run the manifest, then
// visit again and check the browser fetched the new names (not cached old bytes).
// node scripts/test-room-cache.mjs [url]
import { chromium } from "playwright";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
const url = process.argv[2] ?? "http://localhost:3200";
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "rooms-cache-"));
const ctx = await chromium.launchPersistentContext(profile, { channel: "chrome", args: ["--use-angle=metal"], viewport: { width: 1200, height: 800 } });
const seen = async () => {
  const pg = await ctx.newPage();
  const got = [];
  pg.on("response", (r) => r.url().includes("/rooms/") && got.push({ url: r.url().replace(url, ""), status: r.status(), cached: r.request().redirectedFrom() ? false : undefined }));
  await pg.goto(url, { waitUntil: "load" });
  await pg.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2));
  await pg.waitForTimeout(8000);
  await pg.close();
  return got;
};
const f = "public/rooms/ground_albedo_lo.webp";
const orig = fs.readFileSync(f);
try {
  const a = await seen();
  // a "new bake": the same image with one extra byte of metadata
  fs.writeFileSync(f, Buffer.concat([orig, Buffer.from([0])]));
  execFileSync("node", ["scripts/rooms-manifest.mjs"]);
  const b = await seen();
  const nameA = a.find((r) => r.url.includes("ground_albedo_lo"))?.url;
  const nameB = b.find((r) => r.url.includes("ground_albedo_lo"))?.url;
  const manifestB = b.find((r) => r.url.includes("manifest.json"));
  console.log("first visit :", nameA);
  console.log("second visit:", nameB, "| manifest status", manifestB?.status);
  console.log(nameA && nameB && nameA !== nameB ? "PASS: the changed file was fetched under its new name" : "FAIL");
} finally {
  fs.writeFileSync(f, orig);
  execFileSync("node", ["scripts/rooms-manifest.mjs"]);
  await ctx.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
