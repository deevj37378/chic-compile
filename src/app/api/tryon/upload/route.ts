/**
 * Upload a person or garment photo to the try-on engine ahead of time (free), so a
 * try-on can start the moment it is needed. Body: the raw JPEG/PNG/WebP bytes.
 * The photo passes through this function and is never stored or logged here.
 */
import { cleanImage, errorResponse, HttpError, json, readBody, sameOrigin, visitor } from "@/lib/server/http";
import { EngineError, ENGINES } from "@/lib/server/tryon";
import { spend } from "@/lib/server/limits";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const v = visitor(request);
    const url = new URL(request.url);
    const kind = url.searchParams.get("kind") === "person" ? "person" : "garment";
    if (kind === "person" && request.headers.get("x-consent") !== "adult-own-photo")
      throw new HttpError(403, "Please confirm you are an adult and this is your own photo first.", "CONSENT_REQUIRED");
    await spend("model", v); // uploads are free at Clothsy but still worth a burst limit
    const img = await cleanImage(await readBody(request), {
      maxSide: kind === "person" ? 1600 : 1280,
      minSide: kind === "person" ? 384 : 160,
      format: "jpeg",
      quality: 92,
    });
    const up = await ENGINES.clothsy.upload!(img, kind);
    return json({ ref: up.ref, expiresAt: up.expiresAt, width: img.width, height: img.height, bytes: img.buf.length }, 200, v.setCookie ? { "set-cookie": v.setCookie } : {});
  } catch (e) {
    if (e instanceof EngineError) return json({ error: e.message, code: e.code, retry: e.retryable }, e.status);
    return errorResponse(e);
  }
}
