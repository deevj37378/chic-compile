// Write the site's exact camera (position, target, vertical fov) for a range of tour progress,
// so Blender can render the same views.  node --import ./test/register.mjs scripts/render/camera-path.ts <from> <to> <frames> <out.json>
import { writeFileSync } from "node:fs";
import * as THREE from "three";
import { cameraAt } from "../../src/lib/tour.ts";

const [from, to, n, out] = [Number(process.argv[2] ?? 2.62), Number(process.argv[3] ?? 3.4), Number(process.argv[4] ?? 48), process.argv[5] ?? "private/render/atelier-cams.json"];
const pos = new THREE.Vector3();
const look = new THREE.Vector3();
const frames = [];
for (let i = 0; i < n; i++) {
  const p = from + ((to - from) * i) / Math.max(1, n - 1);
  const fov = cameraAt(p, pos, look);
  // three.js (y up, z south) → Blender (z up, y north): (x, y, z) → (x, -z, y)
  frames.push({ p: +p.toFixed(4), pos: [pos.x, -pos.z, pos.y], look: [look.x, -look.z, look.y], fov });
}
writeFileSync(out, JSON.stringify({ from, to, frames }, null, 1));
console.log("wrote", out, frames.length, "frames");
