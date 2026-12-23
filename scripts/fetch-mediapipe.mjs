// Self-host MediaPipe for the figure cut-out (Apache-2.0): copy the wasm from node_modules and
// download the two Google models once. Runs before dev and build; files are not committed.
import fs from "node:fs";
import path from "node:path";
const OUT = "public/mediapipe";
const MODELS = {
  "selfie_multiclass_256x256.tflite": "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite",
  "pose_landmarker_full.task": "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task",
};
fs.mkdirSync(path.join(OUT, "wasm"), { recursive: true });
fs.mkdirSync(path.join(OUT, "models"), { recursive: true });
const src = "node_modules/@mediapipe/tasks-vision/wasm";
for (const f of fs.readdirSync(src)) if (f.startsWith("vision_wasm_internal.")) fs.copyFileSync(path.join(src, f), path.join(OUT, "wasm", f));
for (const [name, url] of Object.entries(MODELS)) {
  const dest = path.join(OUT, "models", name);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1e6) continue;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
  console.log("downloaded", name);
}
console.log("mediapipe ready");
