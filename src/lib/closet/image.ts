/**
 * Reading photos in the browser: check the real file type from its first bytes,
 * refuse files that are not photos or are too big, and decode large photos straight
 * to a working size so a 50-megapixel image does not exhaust a phone's memory.
 */

export const MAX_BYTES = 40 * 1024 * 1024;
export const MAX_PIXELS = 120e6;
/** longest side kept for cutting out garments */
export const WORK_SIZE = 2048;
/** longest side sent to Gemini for tagging */
export const DETECT_SIZE = 1536;

export class PhotoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PhotoError";
  }
}

type Kind = "jpeg" | "png" | "webp" | "gif" | "avif" | "heic" | "unknown";

export async function sniff(file: Blob): Promise<Kind> {
  const b = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  const s = (o: number, n: number) => String.fromCharCode(...b.slice(o, o + n));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b[0] === 0x89 && s(1, 3) === "PNG") return "png";
  if (s(0, 4) === "RIFF" && s(8, 4) === "WEBP") return "webp";
  if (s(0, 3) === "GIF") return "gif";
  if (s(4, 4) === "ftyp") {
    const brand = s(8, 4);
    if (brand === "avif" || brand === "avis") return "avif";
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1", "heim", "heis"].includes(brand)) return "heic";
  }
  return "unknown";
}

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(n > 10 * 1024 * 1024 ? 0 : 1)} MB`;

export interface LoadedPhoto {
  name: string;
  /** working copy, longest side <= WORK_SIZE */
  canvas: HTMLCanvasElement;
  originalWidth: number;
  originalHeight: number;
}

function naturalSize(url: string) {
  return new Promise<{ w: number; h: number }>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => reject(new Error("decode"));
    img.src = url;
  });
}

export async function loadPhoto(file: File): Promise<LoadedPhoto> {
  const kind = await sniff(file);
  if (kind === "unknown") throw new PhotoError(`“${file.name}” is not a photo. Use a JPEG, PNG or WebP image.`);
  if (kind === "gif") throw new PhotoError(`“${file.name}” is a GIF. Use a JPEG, PNG or WebP photo.`);
  if (file.size > MAX_BYTES) throw new PhotoError(`“${file.name}” is ${mb(file.size)}. Photos up to ${mb(MAX_BYTES)} are accepted.`);
  const url = URL.createObjectURL(file);
  try {
    let size: { w: number; h: number };
    try {
      size = await naturalSize(url);
    } catch {
      if (kind === "heic")
        throw new PhotoError(
          `“${file.name}” is a HEIC photo, which this browser cannot open. On iPhone, choose Settings › Camera › Formats › Most Compatible, or share it as JPEG.`,
        );
      throw new PhotoError(`“${file.name}” could not be opened. It may be damaged.`);
    }
    if (size.w * size.h > MAX_PIXELS)
      throw new PhotoError(`“${file.name}” is ${Math.round((size.w * size.h) / 1e6)} megapixels, too large to process here. Resize it below ${MAX_PIXELS / 1e6} megapixels.`);
    const scale = Math.min(1, WORK_SIZE / Math.max(size.w, size.h));
    const w = Math.max(1, Math.round(size.w * scale));
    const h = Math.max(1, Math.round(size.h * scale));
    // decode directly at the working size (orientation from EXIF is applied by the browser)
    const bmp = await createImageBitmap(file, { resizeWidth: w, resizeHeight: h, resizeQuality: "high", imageOrientation: "from-image" });
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext("2d")!.drawImage(bmp, 0, 0);
    bmp.close();
    return { name: file.name, canvas, originalWidth: size.w, originalHeight: size.h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function toBlob(c: HTMLCanvasElement, type: string, q?: number) {
  return new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), type, q));
}

/** JPEG data URL for tagging, longest side <= DETECT_SIZE. */
export async function detectionImage(src: HTMLCanvasElement) {
  const s = Math.min(1, DETECT_SIZE / Math.max(src.width, src.height));
  const c = document.createElement("canvas");
  c.width = Math.round(src.width * s);
  c.height = Math.round(src.height * s);
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.86);
}

/** Crop a 0..1000 box with a little padding. */
export function cropBox(src: HTMLCanvasElement, box: [number, number, number, number], pad = 0.04) {
  const [y0, x0, y1, x1] = box;
  const W = src.width, H = src.height;
  const bw = ((x1 - x0) / 1000) * W, bh = ((y1 - y0) / 1000) * H;
  const left = Math.max(0, Math.floor((x0 / 1000) * W - bw * pad));
  const top = Math.max(0, Math.floor((y0 / 1000) * H - bh * pad));
  const right = Math.min(W, Math.ceil((x1 / 1000) * W + bw * pad));
  const bottom = Math.min(H, Math.ceil((y1 / 1000) * H + bh * pad));
  const c = document.createElement("canvas");
  c.width = Math.max(1, right - left);
  c.height = Math.max(1, bottom - top);
  c.getContext("2d")!.drawImage(src, left, top, c.width, c.height, 0, 0, c.width, c.height);
  // where the crop sits in the photo (to look up the person model's labels)
  c.dataset.ox = String(left);
  c.dataset.oy = String(top);
  return c;
}

/** Trim transparent borders and cap the size. */
export function trimAlpha(c: HTMLCanvasElement, maxSide = 1024, threshold = 12) {
  const g = c.getContext("2d", { willReadFrequently: true })!;
  const { data, width: w, height: h } = g.getImageData(0, 0, c.width, c.height);
  let top = h, left = w, right = -1, bottom = -1, solid = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = data[(y * w + x) * 4 + 3];
      if (a > threshold) {
        if (y < top) top = y;
        if (y > bottom) bottom = y;
        if (x < left) left = x;
        if (x > right) right = x;
        if (a > 200) solid++;
      }
    }
  if (bottom < 0) return { canvas: c, coverage: 0 };
  const tw = right - left + 1, th = bottom - top + 1;
  const s = Math.min(1, maxSide / Math.max(tw, th));
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(tw * s));
  out.height = Math.max(1, Math.round(th * s));
  const og = out.getContext("2d")!;
  og.imageSmoothingQuality = "high";
  og.drawImage(c, left, top, tw, th, 0, 0, out.width, out.height);
  return { canvas: out, coverage: solid / (w * h) };
}
