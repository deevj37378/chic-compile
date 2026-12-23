/**
 * Background removal and cutout clean-up.
 * - matte(): BiRefNet (MIT) on its free Space returns an RGBA cutout.
 * - cleanCutout(): replaces the colour of semi-transparent edge pixels with the colour of the
 *   nearby opaque subject, so no grey or dark halo from the old background survives, then trims.
 */
import sharp from "sharp";
import { callSpace, fetchResult, fileArg } from "./spaces.ts";

export const MATTE_SPACE = "ZhengPeng7/BiRefNet_demo";

export async function matte(image: Buffer, weights = "BiRefNet_HR-matting"): Promise<Buffer> {
  const meta = await sharp(image).metadata();
  const w = meta.width ?? 1024;
  const h = meta.height ?? 1024;
  const png = await sharp(image).rotate().png().toBuffer();
  const data = await callSpace(MATTE_SPACE, "/image", { images: fileArg(png), resolution: `${w}x${h}`, weights_file: weights });
  const pair = (Array.isArray(data[0]) ? data[0] : data) as unknown[];
  // the slider returns [original, cutout]; take the one with an alpha channel
  for (const ref of [...pair].reverse()) {
    const buf = await fetchResult(ref);
    if ((await sharp(buf).metadata()).hasAlpha) return buf;
  }
  throw new Error("Background removal returned no transparent image");
}

export interface Raw {
  data: Uint8Array; // RGBA
  width: number;
  height: number;
}

export async function toRaw(buf: Buffer): Promise<Raw> {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height };
}

/** Separable box blur of a single float channel, `passes` times (≈ gaussian). */
function blur(src: Float32Array, w: number, h: number, r: number, passes = 2) {
  let a = src;
  const tmp = new Float32Array(w * h);
  for (let p = 0; p < passes; p++) {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      let acc = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++) acc += a[row + Math.min(w - 1, Math.max(0, x))];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = acc / (2 * r + 1);
        acc += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = acc / (2 * r + 1);
        acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
      }
    }
    a = out;
  }
  return a;
}

/** Edge colour decontamination: estimate the subject colour at each edge pixel from opaque neighbours. */
export function decontaminate(img: Raw, radii = [3, 12]): Raw {
  const { data, width: w, height: h } = img;
  const n = w * h;
  const alpha = new Float32Array(n);
  const solid = new Float32Array(n); // weight: only nearly-opaque pixels donate colour
  for (let i = 0; i < n; i++) {
    alpha[i] = data[i * 4 + 3] / 255;
    solid[i] = alpha[i] > 0.92 ? 1 : 0;
  }
  const out = new Uint8Array(data);
  const done = new Uint8Array(n);
  for (const r of radii) {
    const wsum = blur(solid, w, h, r);
    const ch = [0, 1, 2].map((c) => {
      const v = new Float32Array(n);
      for (let i = 0; i < n; i++) v[i] = solid[i] * data[i * 4 + c];
      return blur(v, w, h, r);
    });
    for (let i = 0; i < n; i++) {
      if (done[i] || alpha[i] > 0.92 || alpha[i] < 0.004) continue;
      if (wsum[i] > 1e-3) {
        for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(ch[c][i] / wsum[i]);
        done[i] = 1;
      }
    }
  }
  return { data: out, width: w, height: h };
}

export interface CutoutInfo {
  width: number;
  height: number;
  /** subject bounds inside the image, px */
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** horizontal centre of the feet (bottom 4% of the subject), px */
  footX: number;
}

/** Trim to the subject with a small margin and measure it. */
export async function trimAndMeasure(img: Raw, marginFrac = 0.02): Promise<{ png: Buffer; info: CutoutInfo }> {
  const { data, width: w, height: h } = img;
  let top = h, bottom = -1, left = w, right = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (data[(y * w + x) * 4 + 3] > 24) {
        if (y < top) top = y;
        if (y > bottom) bottom = y;
        if (x < left) left = x;
        if (x > right) right = x;
      }
  if (bottom < 0) throw new Error("No person found in the image");
  const m = Math.round((bottom - top) * marginFrac);
  const x0 = Math.max(0, left - m), y0 = Math.max(0, top - m);
  const x1 = Math.min(w - 1, right + m), y1 = Math.min(h - 1, bottom + m);
  const band = Math.max(2, Math.round((bottom - top) * 0.04));
  let sx = 0, sn = 0;
  for (let y = bottom - band; y <= bottom; y++)
    for (let x = left; x <= right; x++) {
      const a = data[(y * w + x) * 4 + 3];
      if (a > 128) { sx += x; sn++; }
    }
  const png = await sharp(Buffer.from(data), { raw: { width: w, height: h, channels: 4 } })
    .extract({ left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 })
    .png()
    .toBuffer();
  return {
    png,
    info: {
      width: x1 - x0 + 1,
      height: y1 - y0 + 1,
      top: top - y0,
      bottom: bottom - y0,
      left: left - x0,
      right: right - x0,
      footX: (sn ? sx / sn : (left + right) / 2) - x0,
    },
  };
}

/** A hard-edged copy for 3D generation: its pipeline composites onto black, so soft edges turn dark. */
export async function hardEdge(img: Raw, threshold = 140): Promise<Buffer> {
  const d = new Uint8Array(img.data);
  for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= threshold ? 255 : 0;
  return sharp(Buffer.from(d), { raw: { width: img.width, height: img.height, channels: 4 } }).png().toBuffer();
}
