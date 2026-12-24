/**
 * Background removal in the browser with BiRefNet-lite (MIT) through transformers.js.
 * The model (about 100-125 MB) downloads once from Hugging Face and is cached by the browser;
 * photos never leave the device for this step.
 */
import { reportDownload } from "../figure/progress";
import { trimAlpha } from "./image";

/**
 * BiRefNet-lite (MIT), with its graph rewritten to fit WebGPU's storage-buffer limit
 * (weights unchanged). The stock 1024 px export runs out of memory on WebAssembly, so
 * browsers without WebGPU use a simple plain-background remover instead (see plainBackground).
 */
export const CUTOUT_MODEL_ID = "wonfy/BiRefNet_lite-ONNX-webgpu";
let modelOverride: string | null = null;
let DTYPE: string = "fp16";

type Mask = { width: number; height: number; data: Uint8Array | Uint8ClampedArray };
type Segmenter = (img: unknown) => Promise<Mask>;

let loading: Promise<Segmenter> | null = null;
/** set once the model has failed on this machine: use the plain-background remover from then on */
let usePlain = false;
let inputSize = 1024;

class NoWebGPU extends Error {
  constructor() {
    super("WebGPU is not available");
  }
}
export type ModelProgress = { loaded: number; total: number } | null;

/* minimal WebGPU shapes, to avoid depending on @webgpu/types */
interface Adapter {
  limits: Record<string, number>;
  features: Set<string>;
  requestDevice(d: { requiredLimits?: Record<string, number>; requiredFeatures?: string[] }): Promise<unknown>;
}

/**
 * ONNX Runtime asks WebGPU for default limits (10 storage buffers per shader), which
 * BiRefNet exceeds. Create the device ourselves with the adapter's real limits.
 */
async function webgpuDevice(): Promise<unknown | null> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: (o?: object) => Promise<Adapter | null> } }).gpu;
    const adapter = gpu && (await gpu.requestAdapter({ powerPreference: "high-performance" }));
    if (!adapter) return null;
    const keys = [
      "maxStorageBuffersPerShaderStage",
      "maxBufferSize",
      "maxStorageBufferBindingSize",
      "maxComputeWorkgroupStorageSize",
      "maxComputeInvocationsPerWorkgroup",
      "maxComputeWorkgroupSizeX",
      "maxComputeWorkgroupSizeY",
      "maxComputeWorkgroupSizeZ",
      "maxComputeWorkgroupsPerDimension",
    ];
    const requiredLimits: Record<string, number> = {};
    for (const k of keys) if (typeof adapter.limits[k] === "number") requiredLimits[k] = adapter.limits[k];
    const requiredFeatures = ["shader-f16", "subgroups"].filter((f) => adapter.features.has(f));
    return await adapter.requestDevice({ requiredLimits, requiredFeatures });
  } catch {
    return null;
  }
}

/** which backend ran the last cut-out, for tests and diagnostics */
export let cutoutDevice: "webgpu" | "plain" | null = null;

export function loadSegmenter(onProgress?: (p: ModelProgress) => void): Promise<Segmenter> {
  if (loading) return loading;
  loading = (async () => {
    const { AutoModel, AutoProcessor, RawImage, env } = await import("@huggingface/transformers");
    type Tensor = import("@huggingface/transformers").Tensor;
    env.allowLocalModels = false;
    let device: "webgpu" | "wasm" = "wasm";
    if (usePlain) throw new NoWebGPU();
    {
      const dev = await webgpuDevice();
      const ortEnv = (env.backends as unknown as { onnx?: { webgpu?: { device?: unknown } } }).onnx;
      if (dev && ortEnv?.webgpu) {
        try {
          ortEnv.webgpu.device = dev;
          device = "webgpu";
        } catch {
          // already initialised with another device: use it as it is
          device = "webgpu";
        }
      }
    }
    if (device !== "webgpu") throw new NoWebGPU();
    cutoutDevice = device;
    const files = new Map<string, { loaded: number; total: number }>();

    inputSize = 1024;
    const CUTOUT_MODEL = modelOverride ?? CUTOUT_MODEL_ID;
    const progress_callback = (e: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (e.status === "progress" && e.file) {
        files.set(e.file, { loaded: e.loaded ?? 0, total: e.total ?? 0 });
        reportDownload(`remover:${e.file}`, e.loaded ?? 0, e.total ?? 0);
        let loaded = 0, total = 0;
        files.forEach((f) => ((loaded += f.loaded), (total += f.total)));
        onProgress?.({ loaded, total });
      }
    };
    const [processor, model] = await Promise.all([
      AutoProcessor.from_pretrained(CUTOUT_MODEL, { progress_callback }),
      AutoModel.from_pretrained(CUTOUT_MODEL, { device, dtype: DTYPE as "fp16", progress_callback }),
    ]);
    const ip = (processor as unknown as { image_processor: { size: unknown; config?: { size?: unknown } } }).image_processor;
    ip.size = { width: inputSize, height: inputSize };
    if (ip.config) ip.config.size = ip.size;
    onProgress?.(null);
    const seg: Segmenter = async (image) => {
      const { pixel_values } = await (processor as unknown as (i: unknown) => Promise<{ pixel_values: unknown }>)(image);
      const out = (await (model as unknown as (x: object) => Promise<Record<string, Tensor>>)({ input_image: pixel_values })) as Record<string, Tensor>;
      const t = (out.output_image ?? Object.values(out)[0]) as Tensor;
      const m = (t as unknown as { [k: number]: Tensor })[0].sigmoid().mul(255).to("uint8");
      const raw = RawImage.fromTensor(m);
      const { width, height } = image as { width: number; height: number };
      const r = await raw.resize(width, height);
      return { width: r.width, height: r.height, data: r.data as Uint8Array };
    };
    return seg as unknown as Segmenter;
  })();
  loading.catch(() => (loading = null));
  return loading;
}

/**
 * Fallback without a model: flood-fill the background from the crop's border, accepting
 * pixels close in colour to the border, then feather the edge. Works for clothes laid on
 * a bed, floor or plain wall; on busy backgrounds the coverage check rejects it.
 */
export function plainBackground(crop: HTMLCanvasElement): Mask | null {
  const S = Math.min(1, 640 / Math.max(crop.width, crop.height));
  const w = Math.max(1, Math.round(crop.width * S)), h = Math.max(1, Math.round(crop.height * S));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(crop, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  // border colour statistics
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1);
  const lab = (i: number) => [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]];
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // only for plain backgrounds: the border must be close to one colour
  const med = [0, 1, 2].map((k) => border.map((i) => d[i * 4 + k]).sort((x, y) => x - y)[border.length >> 1]);
  const far = border.filter((i) => dist(lab(i), med) > 40).length / border.length;
  if (far > 0.12) return null;
  const bg = new Uint8Array(w * h);
  const queue: number[] = [];
  const TOL = 34;
  for (const i of border) {
    if (!bg[i]) {
      bg[i] = 1;
      queue.push(i);
    }
  }
  while (queue.length) {
    const i = queue.pop()!;
    const x = i % w, y = (i - x) / w;
    const ci = lab(i);
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (j < 0 || bg[j]) continue;
      if (dist(ci, lab(j)) < TOL * 0.45) {
        bg[j] = 1;
        queue.push(j);
      }
    }
  }
  // soft edge: box blur of the mask
  const a = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) a[i] = bg[i] ? 0 : 255;
  const r = 1;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s2 = 0, n = 0;
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          s2 += a[yy * w + xx];
          n++;
        }
      out[y * w + x] = s2 / n;
    }
  // back to the crop's size
  const m = document.createElement("canvas");
  m.width = w;
  m.height = h;
  const mg = m.getContext("2d")!;
  const img = mg.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    img.data[i * 4 + 3] = out[i];
  }
  mg.putImageData(img, 0, 0);
  const big = document.createElement("canvas");
  big.width = crop.width;
  big.height = crop.height;
  const bgc = big.getContext("2d", { willReadFrequently: true })!;
  bgc.drawImage(m, 0, 0, crop.width, crop.height);
  const ad = bgc.getImageData(0, 0, crop.width, crop.height).data;
  const mask = new Uint8Array(crop.width * crop.height);
  for (let i = 0; i < mask.length; i++) mask[i] = ad[i * 4 + 3];
  return { width: crop.width, height: crop.height, data: mask };
}

/**
 * Cut one garment out of its crop. Returns null when the model finds no clear subject,
 * so the caller can keep the plain crop instead.
 */
export async function cutOut(crop: HTMLCanvasElement, onProgress?: (p: ModelProgress) => void, maxSide = 1024) {
  const { RawImage } = await import("@huggingface/transformers");
  const input = RawImage.fromCanvas(crop);
  let out: Mask;
  try {
    out = await (await loadSegmenter(onProgress))(input);
  } catch (e) {
    if (!(e instanceof NoWebGPU)) console.warn("cut-out model failed, using the plain-background remover", e);
    usePlain = true;
    loading = null;
    cutoutDevice = "plain";
    const plain = plainBackground(crop);
    if (!plain) return null;
    out = plain;
  }
  const c = document.createElement("canvas");
  c.width = out.width;
  c.height = out.height;
  const g = c.getContext("2d")!;
  const src = crop.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, crop.width, crop.height).data;
  const rgba = new Uint8ClampedArray(out.width * out.height * 4);
  for (let i = 0; i < out.width * out.height; i++) {
    rgba[i * 4] = src[i * 4];
    rgba[i * 4 + 1] = src[i * 4 + 1];
    rgba[i * 4 + 2] = src[i * 4 + 2];
    rgba[i * 4 + 3] = out.data[i];
  }
  g.putImageData(new ImageData(rgba, out.width, out.height), 0, 0);
  const t = trimAlpha(c, maxSide);
  if (t.coverage < 0.02) return null;
  // the box is drawn tight round the garment, so the garment fills much of it. A small
  // coverage means the remover probably picked something else (a book lying on a shirt, hangers)
  return { canvas: t.canvas, confident: t.coverage >= 0.22 };
}

// development only: run the cut-out on an image URL from the browser console or tests
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
  (window as unknown as { __cutoutTest?: unknown }).__cutoutTest = async (url: string, device?: "wasm" | "webgpu", model?: string, dtype?: string) => {
    usePlain = device === "wasm";
    modelOverride = model || null;
    if (dtype) DTYPE = dtype;
    loading = null;
    const img = await createImageBitmap(await (await fetch(url)).blob());
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    c.getContext("2d")!.drawImage(img, 0, 0);
    const t = performance.now();
    const out = await cutOut(c);
    return { device: cutoutDevice, ok: !!out, confident: out?.confident, ms: Math.round(performance.now() - t), w: out?.canvas.width, h: out?.canvas.height, png: out?.canvas.toDataURL("image/png") };
  };
}

/** BiRefNet's soft mask at the canvas's full size (not trimmed), or null without WebGPU. */
/** Start downloading the background remover early (after consent), so the figure is quick. */
export function preloadSegmenter() {
  loadSegmenter().catch(() => {});
}

export async function birefnetMask(canvas: HTMLCanvasElement): Promise<Mask | null> {
  const { RawImage } = await import("@huggingface/transformers");
  try {
    return await (await loadSegmenter())(RawImage.fromCanvas(canvas));
  } catch {
    return null;
  }
}
export type { Mask };
