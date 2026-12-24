/**
 * Turning a photo of a person (their own photo or a try-on result) into the figure that
 * stands in the Atelier: background removed on this device, trimmed to head and feet,
 * and the feet found so the contact shadow sits under both shoes. Cached by image key.
 */
import { getMeta, setMeta } from "../closet/db";
import { cutOut, plainBackground } from "../closet/cutout";
import { canvasBlob, canvasOf, decode } from "../tryon/client";

export interface FigureCut {
  /** transparent PNG, trimmed to the person */
  blob: Blob;
  width: number;
  height: number;
  /** feet as x ranges (0..1 of width) along the bottom edge */
  feet: [number, number][];
  /** true when the background could not be removed and the photo is shown in a frame */
  framed: boolean;
  /** gentle exposure and white balance for the whole picture (never from skin) */
  gain?: [number, number, number];
  /** the preview gate's verdict for the visitor's own photo */
  quality?: { ok: boolean; problems: string[]; notes: string[] };
  method?: string;
  /** where the cut-out sits in the photo, as fractions [x, y, w, h] */
  crop?: [number, number, number, number];
  /** touched up by hand with the brush */
  edited?: boolean;
}

/** Cut-out version: bump whenever the cut-out changes so old ones are redone. */
export const CUT_VERSION = "v4";

const inflight = new Map<string, Promise<FigureCut>>();

export function figureCut(key: string, image: Blob, fresh = false): Promise<FigureCut> {
  const k = `cut:${CUT_VERSION}:${key}`;
  if (fresh) inflight.delete(k);
  let p = inflight.get(k);
  if (p) return p;
  p = (async () => {
    const hit = await getMeta<FigureCut>(k);
    if (hit) return hit;
    // the person model + BiRefNet: only the connected person, measured head to soles
    try {
      const { personFigure } = await import("./person");
      const f = await personFigure(image);
      if (f.width > 20 && f.height > 60) {
        const res: FigureCut = { blob: f.blob, width: f.width, height: f.height, feet: f.feet, framed: false, gain: f.gain, quality: f.quality, method: f.method, crop: f.crop };
        await setMeta(k, res).catch(() => {});
        return res;
      }
    } catch (e) {
      console.warn("person cut-out failed, using the general remover", e);
    }
    const bmp = await decode(image);
    const c = canvasOf(bmp.width, bmp.height);
    c.getContext("2d")!.drawImage(bmp, 0, 0);
    bmp.close();
    let cut: HTMLCanvasElement | null = null;
    try {
      const r = await cutOut(c, undefined, 2048);
      // a photo of one person: any clean cut-out will do (a side view fills only ~10% of the frame,
      // below the garment-crop confidence threshold)
      if (r) cut = r.canvas;
    } catch {
      /* no WebGPU: try the plain-background remover below */
    }
    if (!cut) {
      const m = plainBackground(c);
      if (m) {
        const g = c.getContext("2d", { willReadFrequently: true })!;
        const d = g.getImageData(0, 0, c.width, c.height);
        for (let i = 0; i < m.data.length; i++) d.data[i * 4 + 3] = m.data[i];
        g.putImageData(d, 0, 0);
        const { trimAlpha } = await import("../closet/image");
        const t = trimAlpha(c, 2048);
        if (t.coverage > 0.08) cut = t.canvas;
      }
    }
    const framed = !cut;
    const out = cut ?? c;
    const res: FigureCut = { blob: await canvasBlob(out, framed ? "image/jpeg" : "image/png", 0.92), width: out.width, height: out.height, feet: framed ? [[0.3, 0.7]] : findFeet(out), framed };
    await setMeta(k, res).catch(() => {});
    return res;
  })();
  inflight.set(k, p);
  p.finally(() => {
    inflight.delete(k);
    import("./progress").then((m) => m.setFigureStage("done"));
  }).catch(() => {});
  return p;
}

/** Opaque runs along the bottom 3% of a cut-out: the shoes. */
function findFeet(c: HTMLCanvasElement): [number, number][] {
  const g = c.getContext("2d", { willReadFrequently: true })!;
  const rows = Math.max(2, Math.round(c.height * 0.03));
  const d = g.getImageData(0, c.height - rows, c.width, rows).data;
  const col = new Float32Array(c.width);
  for (let y = 0; y < rows; y++) for (let x = 0; x < c.width; x++) col[x] = Math.max(col[x], d[(y * c.width + x) * 4 + 3]);
  const runs: [number, number][] = [];
  let start = -1;
  for (let x = 0; x <= c.width; x++) {
    const on = x < c.width && col[x] > 120;
    if (on && start < 0) start = x;
    if (!on && start >= 0) {
      if (x - start > c.width * 0.02) runs.push([start / c.width, x / c.width]);
      start = -1;
    }
  }
  if (!runs.length) return [[0.35, 0.65]];
  // keep the two widest (two shoes), or one if they touch
  return runs.sort((a, b) => b[1] - b[0] - (a[1] - a[0])).slice(0, 2).sort((a, b) => a[0] - b[0]);
}

/** Contact shadow texture: dark and tight under each foot, a soft pool around both. */
export function shadowCanvas(feet: [number, number][], w = 256, h = 96) {
  const c = canvasOf(w, h);
  const g = c.getContext("2d")!;
  g.filter = "blur(10px)";
  g.fillStyle = "rgba(0,0,0,0.55)";
  g.beginPath();
  g.ellipse(w / 2, h / 2, w * 0.36, h * 0.32, 0, 0, Math.PI * 2);
  g.fill();
  g.filter = "blur(3px)";
  for (const [a, b] of feet) {
    g.fillStyle = "rgba(0,0,0,0.95)";
    g.beginPath();
    // the figure spans the middle 50% of the texture width
    const x0 = w * (0.25 + a * 0.5),
      x1 = w * (0.25 + b * 0.5);
    g.ellipse((x0 + x1) / 2, h / 2, Math.max(4, (x1 - x0) / 2 + 3), h * 0.13, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.filter = "none";
  return c;
}

/** Views of the same look from several angles (the turntable). */
export interface TurnSet {
  key: string;
  method: string;
  /** degrees from the front, sorted */
  frames: { deg: number; image: Blob }[];
  maxDeg: number;
  createdAt: number;
}

export const getTurnSet = (key: string) => getMeta<TurnSet>(`turn:${key}`);
export const saveTurnSet = (t: TurnSet) => setMeta(`turn:${t.key}`, t);

/** The visitor's own figure for a photo (used by the preview before the photo is saved). */
export const personCut = (hash: string, prepared: Blob, fresh = false) => figureCut(hash, prepared, fresh);

/** Download and prepare the figure models in the background (call once consent is given). */
export async function preloadFigureModels() {
  const [{ preloadPersonTools }, { preloadSegmenter }] = await Promise.all([import("./person"), import("../closet/cutout")]);
  preloadPersonTools();
  preloadSegmenter();
}

/** Save a touched-up cut-out in place of the automatic one. */
export async function saveEditedCut(hash: string, cut: FigureCut) {
  await setMeta(`cut:${CUT_VERSION}:${hash}`, { ...cut, edited: true });
}
