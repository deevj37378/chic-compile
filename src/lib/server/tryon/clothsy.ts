/**
 * Clothsy AI, the main try-on engine (official `clothsy-ai` SDK, server only).
 * Docs: https://clothsyai.fabricvton.com/docs/api
 */
import "server-only";
import { Clothsy, ClothsyError, RateLimitError } from "clothsy-ai";
import { EngineError, type PollResult, type StartParams, type TryOnEngine } from "./types";

let client: Clothsy | null = null;
function api() {
  if (!client) client = new Clothsy({ timeoutMs: 30_000, maxRetries: 2 });
  return client;
}

/** Plain-English messages for every documented error code. */
const MESSAGES: Record<string, { status: number; text: string; retry?: boolean }> = {
  PERSON_PHOTO_REJECTED: { status: 422, text: "Clothsy could not use your photo. It needs exactly one adult, clearly visible, ideally full length and facing the camera. Try a different photo." },
  IMAGE_REJECTED: { status: 422, text: "Clothsy could not use one of these photos for a try-on. Try a different photo of you, or a clearer photo of the garment on its own." },
  GARMENT_REJECTED: { status: 422, text: "Clothsy cannot try on this item. It may not be a wearable garment, or the photo shows more than one piece. Try a photo of just this garment." },
  INSUFFICIENT_CREDITS: { status: 402, text: "The try-on service is out of credits for now. Your outfit is saved; try again later." },
  RATE_LIMITED: { status: 429, text: "The try-on service is busy. Waiting a few seconds and trying again.", retry: true },
  IMAGE_TOO_LARGE: { status: 413, text: "That image is larger than 4 MB. It will be resized; please try again." },
  UNSUPPORTED_IMAGE: { status: 415, text: "That image is not a JPEG or PNG." },
  INVALID_IMAGE_ID: { status: 410, text: "An uploaded photo expired (they last 24 hours). Uploading it again.", retry: true },
  CONSENT_REQUIRED: { status: 403, text: "Consent is required before a photo of a person can be processed." },
  INVALID_API_KEY: { status: 503, text: "Try-on is not set up correctly on this server." },
  MISSING_API_KEY: { status: 503, text: "Try-on is not set up on this server." },
  NOT_FOUND: { status: 404, text: "That try-on was not found. It may have expired." },
  INTERNAL_ERROR: { status: 502, text: "The try-on service had a problem. Trying again usually works.", retry: true },
  START_FAILED: { status: 502, text: "The try-on could not be started (no credit was used). Try again.", retry: true },
  UNAVAILABLE: { status: 503, text: "The try-on service is down for a moment. Try again shortly.", retry: true },
  CONNECTION_ERROR: { status: 504, text: "Could not reach the try-on service. Check back in a moment.", retry: true },
  TRYON_FAILED: { status: 422, text: "The try-on did not work for this combination (no credit was used). Try a clearer garment photo." },
};

function wrap(e: unknown): EngineError {
  if (e instanceof EngineError) return e;
  if (e instanceof ClothsyError) {
    const m = MESSAGES[e.code] ?? { status: e.status && e.status >= 400 ? e.status : 502, text: "The try-on service returned an error. Try again." };
    return new EngineError(e.code, m.text, m.status, !!m.retry, e instanceof RateLimitError ? e.retryAfter : undefined);
  }
  return new EngineError("CONNECTION_ERROR", MESSAGES.CONNECTION_ERROR.text, 504, true);
}

/** The result link comes from Clothsy's authenticated API; still require plain HTTPS. */
function resultHostOk(u: string) {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && !url.port && !/^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(url.hostname);
  } catch {
    return false;
  }
}

export const clothsy: TryOnEngine = {
  id: "clothsy",
  label: "Clothsy AI",
  configured: () => !!process.env.CLOTHSY_API_KEY,

  async upload(img, kind) {
    try {
      const r = await api().images.upload(img.buf, { filename: `${kind}.${img.type === "image/png" ? "png" : "jpg"}`, contentType: img.type });
      return { ref: r.id, expiresAt: r.expiresAt };
    } catch (e) {
      throw wrap(e);
    }
  },

  async start(p: StartParams) {
    const ref = async (x: StartParams["person"], kind: "person" | "garment") =>
      "ref" in x ? x.ref : (await clothsy.upload!({ buf: x.bytes, type: "image/jpeg" }, kind)).ref;
    try {
      const [person, garment] = await Promise.all([ref(p.person, "person"), ref(p.garment, "garment")]);
      const t = await api().tryons.create({
        person: { imageId: person },
        garment: { imageId: garment },
        title: p.title.slice(0, 120),
        consent: true,
        idempotencyKey: p.key,
      });
      return { job: t.id };
    } catch (e) {
      throw wrap(e);
    }
  },

  async poll(job: string): Promise<PollResult> {
    let t;
    try {
      t = await api().tryons.retrieve(job);
    } catch (e) {
      throw wrap(e);
    }
    if (t.status === "pending") return { status: "pending" };
    if (t.status === "failed") return { status: "failed", code: "TRYON_FAILED", message: t.message ? `${MESSAGES.TRYON_FAILED.text}` : MESSAGES.TRYON_FAILED.text };
    if (!t.resultUrl || !resultHostOk(t.resultUrl)) return { status: "failed", code: "BAD_RESULT", message: "The try-on service returned an unexpected result link." };
    const res = await fetch(t.resultUrl, { cache: "no-store" });
    if (!res.ok) throw new EngineError("RESULT_DOWNLOAD", "The finished image could not be downloaded. Trying again.", 502, true);
    const image = Buffer.from(await res.arrayBuffer());
    const contentType = res.headers.get("content-type")?.split(";")[0] || (image[0] === 0x89 ? "image/png" : "image/jpeg");
    // re-upload now (free), so the next layer of the outfit can start without another round trip
    let nextRef: string | undefined;
    let nextRefExpiresAt: string | undefined;
    try {
      const up = await clothsy.upload!({ buf: image, type: contentType === "image/png" ? "image/png" : "image/jpeg" }, "person");
      nextRef = up.ref;
      nextRefExpiresAt = up.expiresAt;
    } catch {
      /* the browser uploads it again if needed */
    }
    return { status: "success", image, contentType, nextRef, nextRefExpiresAt };
  },
};

export async function clothsyCredits(): Promise<number | null> {
  if (!process.env.CLOTHSY_API_KEY) return null;
  try {
    return await api().account.credits();
  } catch {
    return null;
  }
}
