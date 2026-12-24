/**
 * The visitor's figure: a clean cut-out of just the person, measured from the top of the head
 * to the soles, with a quality verdict and a gentle light correction. Runs on the device.
 *
 *  1. MediaPipe's multiclass selfie segmenter says which pixels are hair, skin and clothes:
 *     that decides *what* belongs to the person (Apache-2.0, self-hosted in /mediapipe).
 *  2. MediaPipe's pose landmarker finds the head, hands and feet.
 *  3. BiRefNet gives the fine hair and edge detail near the person.
 *  4. Only what is connected to the person is kept (no door frames, furniture or held towels),
 *     holes inside the person are filled, and the old background colour is removed from the edge.
 *
 * The face, skin tone and body are never changed: the only colour change is one gentle gain
 * for the whole picture, estimated from the background (the light), never from skin.
 */
import { birefnetMask } from "../closet/cutout";
import { bbox, decontaminate, dilate, erode, keepPerson } from "./mask";

type Landmark = { x: number; y: number; z?: number; visibility?: number };

export interface PersonQuality {
  /** usable in the room */
  ok: boolean;
  /** plain reasons, most important first */
  problems: string[];
  /** helpful notes that do not stop it */
  notes: string[];
}

export interface PersonFigure {
  /** transparent PNG trimmed from the top of the head to the soles */
  blob: Blob;
  width: number;
  height: number;
  /** each shoe as an x range (0..1 of the width) at the soles */
  feet: [number, number][];
  /** gentle exposure and white-balance gain for the whole picture */
  gain: [number, number, number];
  quality: PersonQuality;
  /** how the cut-out was made */
  method: "person+birefnet" | "person";
  /** where the cut-out sits in the photo, as fractions [x, y, w, h] (for touching up) */
  crop: [number, number, number, number];
}

const BASE = "/mediapipe";

/**
 * MediaPipe's WebAssembly reports usage to Google (odml.pa.googleapis.com). Nothing from this
 * app is sent there: the request is answered here with "no content" (the site's
 * Content-Security-Policy would block it anyway, but noisily).
 */
let telemetryOff = false;
function noTelemetry() {
  if (telemetryOff || typeof window === "undefined") return;
  telemetryOff = true;
  const real = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://odml.pa.googleapis.com/")) return Promise.resolve(new Response(null, { status: 204 }));
    return real(input, init);
  }) as typeof fetch;
}
type Vision = typeof import("@mediapipe/tasks-vision");
let tools: Promise<{ seg: import("@mediapipe/tasks-vision").ImageSegmenter; pose: import("@mediapipe/tasks-vision").PoseLandmarker }> | null = null;

function loadTools() {
  tools ??= (async () => {
    noTelemetry();
    const v: Vision = await import("@mediapipe/tasks-vision");
    const { fetchWithProgress } = await import("./progress");
    // the model files are fetched here (with progress shown) and handed over as buffers
    const [files, segModel, poseModel] = await Promise.all([
      v.FilesetResolver.forVisionTasks(`${BASE}/wasm`),
      fetchWithProgress(`${BASE}/models/selfie_multiclass_256x256.tflite`, "body parts model"),
      fetchWithProgress(`${BASE}/models/pose_landmarker_full.task`, "pose model"),
    ]);
    const make = async <T,>(f: (delegate: "GPU" | "CPU") => Promise<T>) => {
      try {
        return await f("GPU");
      } catch {
        return await f("CPU");
      }
    };
    const [seg, pose] = await Promise.all([
      make((delegate) => v.ImageSegmenter.createFromOptions(files, { baseOptions: { modelAssetBuffer: segModel, delegate }, runningMode: "IMAGE", outputCategoryMask: true, outputConfidenceMasks: false })),
      make((delegate) => v.PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetBuffer: poseModel, delegate }, runningMode: "IMAGE", numPoses: 2 })),
    ]);
    return { seg, pose };
  })();
  tools.catch(() => (tools = null));
  return tools;
}

/** Start downloading and preparing the body models early (after consent), without running them. */
export function preloadPersonTools() {
  loadTools().catch(() => {});
}

// MediaPipe selfie multiclass categories
const HAIR = 1,
  BODY = 2,
  FACE = 3,
  CLOTHES = 4,
  OTHER = 5;
// pose landmark indices
const NOSE = 0,
  L_EYE = 2,
  R_EYE = 5,
  L_SH = 11,
  R_SH = 12,
  L_WR = 15,
  R_WR = 16,
  L_HIP = 23,
  R_HIP = 24,
  L_ANK = 27,
  R_ANK = 28,
  L_HEEL = 29,
  R_HEEL = 30,
  L_TOE = 31,
  R_TOE = 32;

const seen = (l: Landmark | undefined, t = 0.5) => !!l && (l.visibility ?? 1) >= t && l.x > -0.02 && l.x < 1.02 && l.y > -0.02 && l.y < 1.02;

export async function personFigure(source: Blob, maxSide = 2048): Promise<PersonFigure> {
  const bmp = await createImageBitmap(source, { imageOrientation: "from-image" });
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s),
    h = Math.round(bmp.height * s);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const img = g.getImageData(0, 0, w, h);
  const problems: string[] = [];
  const notes: string[] = [];

  const { setFigureStage, yieldToPage } = await import("./progress");
  setFigureStage("models");
  const { seg, pose } = await loadTools();
  setFigureStage("finding");
  await yieldToPage();
  const sr = seg.segment(c);
  const cat = sr.categoryMask!.getAsUint8Array().slice();
  const mw = sr.categoryMask!.width,
    mh = sr.categoryMask!.height;
  sr.close();
  const pr = pose.detect(c);
  const people = pr.landmarks.length;
  const L = (pr.landmarks[0] ?? []) as Landmark[];

  // category mask at image size
  const catAt = (x: number, y: number) => cat[Math.min(mh - 1, Math.floor((y * mh) / h)) * mw + Math.min(mw - 1, Math.floor((x * mw) / w))];
  const P = new Uint8Array(w * h);
  // "other" (accessories) belongs to the person only on the face (glasses) and at the feet (shoes)
  const faceBox = L.length && seen(L[NOSE], 0.3) ? { cx: L[NOSE].x * w, cy: L[NOSE].y * h, r: Math.abs((L[L_SH]?.x ?? 0) - (L[R_SH]?.x ?? 0)) * w * 0.55 + 10 } : null;
  const ankleY = L.length ? Math.min(L[L_ANK]?.y ?? 1, L[R_ANK]?.y ?? 1) * h : h;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = catAt(x, y);
      let on = k === HAIR || k === BODY || k === FACE || k === CLOTHES;
      if (k === OTHER) on = (!!faceBox && Math.hypot(x - faceBox.cx, y - faceBox.cy) < faceBox.r) || y > ankleY - h * 0.02;
      P[y * w + x] = on ? 1 : 0;
    }

  // hands that hold something: drop "other" and clothes-like blobs that stick out beyond the wrist
  // (handled by keepPerson below when they are separate; when joined, the quality note asks)

  // BiRefNet for the fine edge, limited to near the person
  setFigureStage("remover");
  await yieldToPage();
  const bir = await birefnetMask(c);
  setFigureStage("finishing");
  await yieldToPage();
  const near = dilate(P, w, h, Math.max(4, Math.round(h * 0.012)));
  const core = erode(P, w, h, Math.max(2, Math.round(h * 0.006)));
  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < alpha.length; i++) {
    const b = bir ? bir.data[i] : P[i] ? 255 : 0;
    alpha[i] = near[i] ? (core[i] ? Math.max(b, 255) : b) : 0;
  }
  if (!bir) {
    // no WebGPU: soften the person model's hard edge a little
    const soft = dilate(P, w, h, 1);
    for (let i = 0; i < alpha.length; i++) if (soft[i] && !P[i]) alpha[i] = 110;
  }
  const kept = keepPerson(alpha, core, w, h);
  const A = kept.alpha;

  // measure: top of the head to the soles
  const box = bbox(A, w, h);
  if (!box || !L.length) {
    problems.push("No person was found in the photo. Use a full-length photo of yourself, standing.");
    return finish(c, img, A, { x0: 0, y0: 0, x1: w - 1, y1: h - 1 }, L, problems, notes, !!bir);
  }
  let { y0, y1 } = box;
  const { x0, x1 } = box;
  // never let something above the head (a door frame) or a floor shadow set the height
  if (seen(L[NOSE], 0.3) && seen(L[L_SH], 0.3) && seen(L[R_SH], 0.3)) {
    const neck = ((L[L_SH].y + L[R_SH].y) / 2 - L[NOSE].y) * h;
    const headTopMin = L[NOSE].y * h - neck * 1.9;
    if (y0 < headTopMin) y0 = Math.max(0, Math.round(headTopMin));
  }
  const soles = [L[L_HEEL], L[R_HEEL], L[L_TOE], L[R_TOE]].filter((l) => seen(l, 0.3)).map((l) => l.y * h);
  if (soles.length) {
    const sole = Math.max(...soles);
    if (y1 > sole + h * 0.03) y1 = Math.round(sole + h * 0.03);
  }

  // quality gate
  if (people > 1) problems.push("More than one person was found. Use a photo with only you in it.");
  if (!seen(L[NOSE], 0.4) && !seen(L[L_EYE], 0.4) && !seen(L[R_EYE], 0.4)) problems.push("Your head isn't clearly in the photo. Step back so your whole head is in the frame.");
  const feetOk = [L[L_HEEL], L[R_HEEL], L[L_TOE], L[R_TOE], L[L_ANK], L[R_ANK]].filter((l) => seen(l, 0.4)).length >= 3;
  if (!feetOk || y1 >= h - 2) problems.push("Your feet aren't fully in the photo. Leave a little space below your shoes.");
  if (y0 <= 1) problems.push("The top of your head is cut off. Leave a little space above your head.");
  if (!seen(L[L_WR], 0.3) || !seen(L[R_WR], 0.3)) notes.push("One hand is hidden. Let both arms hang loosely by your sides for the best result.");
  if (kept.dropped > kept.kept * 0.06) notes.push("Something behind you was removed from the cut-out (a door, furniture or an object). Check the preview.");
  const height = y1 - y0;
  if (height < 500) problems.push(`You appear quite small in the photo (${height} pixels tall). Stand closer, or use a sharper photo.`);
  // holding something: a large clothes/other blob beyond a wrist, away from the hips
  for (const wr of [L[L_WR], L[R_WR]]) {
    if (!seen(wr, 0.4)) continue;
    const hipX = ((L[L_HIP]?.x ?? 0.5) + (L[R_HIP]?.x ?? 0.5)) / 2;
    const out = wr.x < hipX ? -1 : 1;
    let n = 0;
    const cx = Math.round(wr.x * w),
      cy = Math.round(wr.y * h),
      r = Math.round(h * 0.05);
    for (let y = cy; y < Math.min(h, cy + r * 2); y++)
      for (let x = cx; out > 0 ? x < Math.min(w, cx + r) : x > Math.max(0, cx - r); x += out) if (A[y * w + x] > 128 && catAt(x, y) === CLOTHES) n++;
    if (n > r * r * 0.9) {
      problems.push("It looks like you're holding something. Put it down, so only you and your clothes are cut out.");
      break;
    }
  }
  const edge = roughEdge(A, w, h, x0, y0, x1, y1);
  if (edge > 0.35) notes.push("The edges of the cut-out are rough. A plain, light background gives a cleaner outline.");
  return finish(c, img, A, { x0, y0, x1, y1 }, L, problems, notes, !!bir);
}

/** Fraction of edge pixels that are jagged (alternating alpha) — a simple roughness measure. */
function roughEdge(A: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number) {
  let edge = 0,
    jag = 0;
  for (let y = y0 + 1; y < y1 - 1; y += 2)
    for (let x = Math.max(1, x0); x < Math.min(w - 1, x1); x++) {
      const a = A[y * w + x] > 128,
        b = A[y * w + x + 1] > 128;
      if (a !== b) {
        edge++;
        const up = A[(y - 1) * w + x] > 128,
          dn = A[(y + 1) * w + x] > 128;
        if (up !== a && dn !== a) jag++;
      }
    }
  return edge ? jag / edge : 0;
}

async function finish(c: HTMLCanvasElement, img: ImageData, A: Uint8Array, b: { x0: number; y0: number; x1: number; y1: number }, L: Landmark[], problems: string[], notes: string[], bir: boolean): Promise<PersonFigure> {
  const w = c.width,
    h = c.height;
  const rgba = img.data;
  // light: estimated from the background (the room's light), never from skin
  let br = 0,
    bg_ = 0,
    bb = 0,
    n = 0;
  for (let i = 0; i < w * h; i += 7)
    if (A[i] === 0) {
      br += rgba[i * 4];
      bg_ += rgba[i * 4 + 1];
      bb += rgba[i * 4 + 2];
      n++;
    }
  let gain: [number, number, number] = [1, 1, 1];
  if (n > 1000) {
    const m = [br / n, bg_ / n, bb / n].map((v) => Math.max(8, v));
    const grey = (m[0] + m[1] + m[2]) / 3;
    // half-strength white balance, clamped; exposure lifted at most +1/3 stop and lowered at
    // most 5% (a bright photo is never darkened enough to change how dark someone's skin looks)
    const wb = m.map((v) => Math.min(1.1, Math.max(0.9, Math.sqrt(grey / v))));
    const lum = (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255;
    const ex = Math.min(1.26, Math.max(0.95, Math.pow(0.55 / Math.max(0.05, lum), 0.25)));
    gain = [wb[0] * ex, wb[1] * ex, wb[2] * ex];
    if (lum < 0.18) notes.push("The photo is dark. Daylight from a window in front of you gives truer colours.");
  }
  // choke the outermost pixel ring (it carries the old background's light colour)
  const ring = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (A[i] && (A[i - 1] < 40 || A[i + 1] < 40 || A[i - w] < 40 || A[i + w] < 40)) ring[i] = 1;
    }
  for (let i = 0; i < w * h; i++) rgba[i * 4 + 3] = ring[i] ? A[i] >> 1 : A[i];
  decontaminate(rgba, w, h, Math.max(2, Math.round(h / 400)));
  // trim to the person, with a 1% margin at the sides only
  const pad = Math.round((b.x1 - b.x0) * 0.04);
  const tx0 = Math.max(0, b.x0 - pad),
    tx1 = Math.min(w - 1, b.x1 + pad);
  const tw = tx1 - tx0 + 1,
    th = b.y1 - b.y0 + 1;
  const out = document.createElement("canvas");
  out.width = tw;
  out.height = th;
  const og = out.getContext("2d")!;
  const full = document.createElement("canvas");
  full.width = w;
  full.height = h;
  full.getContext("2d")!.putImageData(img, 0, 0);
  og.drawImage(full, tx0, b.y0, tw, th, 0, 0, tw, th);
  // feet for the contact shadows: from the pose when it is sure, otherwise from the soles' outline
  const feet: [number, number][] = [];
  for (const [heel, toe] of [
    [L[L_HEEL], L[L_TOE]],
    [L[R_HEEL], L[R_TOE]],
  ] as const) {
    if (!seen(heel, 0.3) || !seen(toe, 0.3)) continue;
    const xa = (Math.min(heel.x, toe.x) * w - tx0) / tw,
      xb = (Math.max(heel.x, toe.x) * w - tx0) / tw;
    const mid = (xa + xb) / 2,
      half = Math.max(0.05, (xb - xa) / 2 + 0.02);
    feet.push([Math.max(0, mid - half), Math.min(1, mid + half)]);
  }
  if (!feet.length) feet.push([0.32, 0.68]);
  const blob = await new Promise<Blob>((res, rej) => out.toBlob((x) => (x ? res(x) : rej(new Error("encode"))), "image/png"));
  return { blob, width: tw, height: th, feet: feet.sort((a, b2) => a[0] - b2[0]), gain, quality: { ok: problems.length === 0, problems, notes }, method: bir ? "person+birefnet" : "person", crop: [tx0 / w, b.y0 / h, tw / w, th / h] };
}

/**
 * For clothes photos: is a person in this photo, and which pixels are hair, skin, face, clothes
 * or accessories? Used so a crop of a worn piece never keeps anyone's face or skin.
 */
export async function personRegions(canvas: HTMLCanvasElement) {
  const { seg, pose } = await loadTools();
  const pr = pose.detect(canvas);
  const hasPerson = pr.landmarks.some((l) => (l as Landmark[]).filter((p) => (p.visibility ?? 1) > 0.5).length >= 6);
  if (!hasPerson) return { hasPerson: false as const };
  const sr = seg.segment(canvas);
  const cat = sr.categoryMask!.getAsUint8Array().slice();
  const mw = sr.categoryMask!.width,
    mh = sr.categoryMask!.height;
  sr.close();
  /** category at a pixel of the photo (0 background, 1 hair, 2 skin, 3 face, 4 clothes, 5 accessories) */
  const at = (x: number, y: number) => cat[Math.min(mh - 1, Math.max(0, Math.floor((y * mh) / canvas.height))) * mw + Math.min(mw - 1, Math.max(0, Math.floor((x * mw) / canvas.width)))];
  return { hasPerson: true as const, at };
}

/**
 * Does a saved clothes picture show a person? True when the pose model finds a body, or a
 * clear face is visible. (Skin-coloured or knitted fabric alone is not enough.)
 */
export async function showsPerson(image: Blob) {
  const { seg, pose } = await loadTools();
  const bmp = await createImageBitmap(image);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const g = c.getContext("2d")!;
  // judge the picture on white, as it is shown
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const pr = pose.detect(c);
  if (pr.landmarks.some((l) => (l as Landmark[]).filter((p) => (p.visibility ?? 1) > 0.6).length >= 8)) return true;
  const sr = seg.segment(c);
  const cat = sr.categoryMask!.getAsUint8Array();
  sr.close();
  let face = 0;
  for (let i = 0; i < cat.length; i++) if (cat[i] === FACE) face++;
  return face / cat.length > 0.01;
}
