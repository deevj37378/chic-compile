// Turn a full-body photo into a figure folder (photo cutout + cleaned 3D splat + manifest).
//   node scripts/make-figure.ts <photo> <id> [--height 1.66] [--steps 30] [--seed 42] [--skip-3d] [--from-ply raw.ply] [--cutout] [--max-turn deg] [--generator "..."] [--licence "..."]
// Writes public/figures/<id>/ and keeps intermediates in pipeline/work/<id>/.
import { readFile } from "node:fs/promises";
import { makeFigure } from "../src/lib/figure/pipeline.ts";

try {
  process.loadEnvFile(".env.local");
} catch {}
const [photo, id, ...rest] = process.argv.slice(2);
if (!photo || !id) {
  console.error("usage: node scripts/make-figure.ts <photo> <id> [--height m] [--steps n] [--seed n] [--skip-3d]");
  process.exit(1);
}
const flag = (k: string) => {
  const i = rest.indexOf(k);
  return i >= 0 ? rest[i + 1] : undefined;
};
const t0 = Date.now();
const m = await makeFigure(await readFile(photo), {
  id,
  outDir: `public/figures/${id}`,
  workDir: `pipeline/work/${id}`,
  heightM: Number(flag("--height") ?? 1.66),
  steps: Number(flag("--steps") ?? 30),
  seed: Number(flag("--seed") ?? 42),
  skip3D: rest.includes("--skip-3d"),
  alreadyCutout: rest.includes("--cutout"),
  maxTurnDeg: flag("--max-turn") ? Number(flag("--max-turn")) : undefined,
  rawPly: flag("--from-ply") ? await readFile(flag("--from-ply")!) : undefined,
  source: { generator: flag("--generator"), licence: flag("--licence"), note: flag("--note") },
  log: (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`),
});
console.log(JSON.stringify({ ...m, source: undefined }, null, 1));
