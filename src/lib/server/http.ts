/**
 * Shared server helpers: JSON replies, the visitor id cookie, same-origin checks and
 * strict image validation. Nothing here logs request bodies or images.
 */
import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import sharp from "sharp";

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

export class HttpError extends Error {
  status: number;
  code?: string;
  extra?: Record<string, unknown>;
  constructor(status: number, message: string, code?: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function errorResponse(e: unknown) {
  // "{reset}" falls back to UTC; the browser shows resetAt in the visitor's own time (lib/reset.ts)
  if (e instanceof HttpError) return json({ error: e.message.replace("{reset}", "midnight UTC"), code: e.code, ...e.extra }, e.status);
  console.warn("unexpected server error:", e instanceof Error ? e.name + ": " + e.message.slice(0, 200) : "unknown");
  return json({ error: "Something went wrong on the server. Please try again." }, 500);
}

/** Secret for signing cookies: SESSION_SECRET, else derived from another server-only key. */
function secret() {
  const base = process.env.SESSION_SECRET || process.env.CLOTHSY_API_KEY || process.env.GEMINI_API_KEY || "";
  if (!base) throw new HttpError(503, "The server is not configured yet.");
  return createHmac("sha256", "chic-compile-cookie").update(base).digest();
}

export function sign(value: string) {
  return value + "." + createHmac("sha256", secret()).update(value).digest("base64url").slice(0, 32);
}

export function verify(signed: string | undefined | null): string | null {
  if (!signed) return null;
  const i = signed.lastIndexOf(".");
  if (i < 1) return null;
  const value = signed.slice(0, i);
  const want = Buffer.from(sign(value));
  const got = Buffer.from(signed);
  return want.length === got.length && timingSafeEqual(want, got) ? value : null;
}

function cookie(request: Request, name: string) {
  const raw = request.headers.get("cookie") ?? "";
  for (const part of raw.split(/;\s*/)) {
    const j = part.indexOf("=");
    if (j > 0 && part.slice(0, j) === name) return decodeURIComponent(part.slice(j + 1));
  }
  return null;
}

export interface Visitor {
  id: string;
  ip: string;
  /** holds the judges' access code */
  judge: boolean;
  /** Set-Cookie header to send back when the id is new */
  setCookie?: string;
}

const isProd = () => process.env.NODE_ENV === "production";

export function visitor(request: Request): Visitor {
  const ip = (request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim().slice(0, 64);
  let id = verify(cookie(request, "cc_vid"));
  let setCookie: string | undefined;
  if (!id) {
    id = randomUUID();
    setCookie = `cc_vid=${encodeURIComponent(sign(id))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${isProd() ? "; Secure" : ""}`;
  }
  const judge = verify(cookie(request, "cc_access")) === "judge";
  return { id, ip, judge, setCookie };
}

export function accessCookie() {
  return `cc_access=${encodeURIComponent(sign("judge"))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${isProd() ? "; Secure" : ""}`;
}

/** Refuse cross-site POSTs (a page elsewhere spending this site's quota). */
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return; // same-origin fetches from older browsers, curl in development
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    if (new URL(origin).host !== host) throw new HttpError(403, "Requests from other sites are not allowed.");
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(403, "Requests from other sites are not allowed.");
  }
}

/** Vercel refuses bodies over 4.5 MB; stay under it. */
export const MAX_BODY = 4_400_000;

export async function readBody(request: Request, max = MAX_BODY): Promise<Buffer> {
  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > max) throw new HttpError(413, "That image is too large to send. It should be under 4 MB.", "IMAGE_TOO_LARGE");
  const buf = Buffer.from(await request.arrayBuffer());
  if (buf.length > max) throw new HttpError(413, "That image is too large to send. It should be under 4 MB.", "IMAGE_TOO_LARGE");
  return buf;
}

export async function readJSON<T>(request: Request, max = MAX_BODY): Promise<T> {
  const buf = await readBody(request, max);
  try {
    return JSON.parse(buf.toString("utf8")) as T;
  } catch {
    throw new HttpError(400, "The request was not valid JSON.");
  }
}

export function sniffImage(b: Buffer): "jpeg" | "png" | "webp" | null {
  if (b.length < 16) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b[0] === 0x89 && b.toString("latin1", 1, 4) === "PNG") return "png";
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

export interface CleanImage {
  buf: Buffer;
  type: "image/jpeg" | "image/png";
  width: number;
  height: number;
}

/**
 * Decode, check and re-encode an image. Re-encoding drops every metadata block (EXIF,
 * GPS, XMP, comments) and anything appended after the image data, and proves the file
 * really is an image of a sensible size.
 */
export async function cleanImage(
  buf: Buffer,
  opts: { maxSide?: number; minSide?: number; format?: "jpeg" | "png"; quality?: number } = {},
): Promise<CleanImage> {
  const kind = sniffImage(buf);
  if (!kind) throw new HttpError(415, "That file is not a JPEG, PNG or WebP image.", "UNSUPPORTED_IMAGE");
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(buf, { limitInputPixels: 60e6 }).metadata();
  } catch {
    throw new HttpError(415, "That image could not be read. It may be damaged.", "UNSUPPORTED_IMAGE");
  }
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  const minSide = opts.minSide ?? 192;
  if (Math.min(w, h) < minSide) throw new HttpError(422, `That image is too small (${w}×${h}). Use one at least ${minSide} pixels on each side.`, "IMAGE_TOO_SMALL");
  const maxSide = opts.maxSide ?? 2048;
  const format = opts.format ?? "jpeg";
  let p = sharp(buf, { limitInputPixels: 60e6 }).rotate(); // apply EXIF orientation, then forget it
  if (Math.max(w, h) > maxSide) p = p.resize({ width: w >= h ? maxSide : undefined, height: h > w ? maxSide : undefined, fit: "inside" });
  if (format === "jpeg") p = p.flatten({ background: "#ffffff" }).jpeg({ quality: opts.quality ?? 92, mozjpeg: true });
  else p = p.png({ compressionLevel: 8 });
  const { data, info } = await p.toBuffer({ resolveWithObject: true });
  return { buf: data, type: format === "jpeg" ? "image/jpeg" : "image/png", width: info.width, height: info.height };
}

/** Parse `data:image/...;base64,...` into bytes (used by JSON endpoints). */
export function fromDataUrl(s: unknown): Buffer {
  const m = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(s ?? ""));
  if (!m) throw new HttpError(415, "Send a JPEG, PNG or WebP image.", "UNSUPPORTED_IMAGE");
  return Buffer.from(m[1], "base64");
}

/** Only these hosts may ever be fetched by the server on a visitor's behalf. */
const SAFE_HOSTS = [/\.fabricvton\.com$/, /\.hf\.space$/, /^huggingface\.co$/, /\.huggingface\.co$/, /^api\.open-meteo\.com$/, /^geocoding-api\.open-meteo\.com$/];
export function safeUrl(u: string): URL {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    throw new HttpError(400, "Invalid link.");
  }
  if (url.protocol !== "https:" || url.port || !SAFE_HOSTS.some((r) => r.test(url.hostname))) throw new HttpError(400, "That link is not allowed.");
  return url;
}
