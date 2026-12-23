/** Poll a try-on. On success the image comes back in the reply, byte for byte as the engine made it. */
import { errorResponse, HttpError, json, visitor } from "@/lib/server/http";
import { engine, EngineError } from "@/lib/server/tryon";
import { incr, refund } from "@/lib/server/limits";

export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const v = visitor(request);
    const job = new URL(request.url).searchParams.get("job") ?? "";
    const m = /^(clothsy|fashn):([A-Za-z0-9_.-]{4,400})$/.exec(job);
    if (!m) throw new HttpError(400, "Unknown try-on.");
    const r = await engine(m[1]).poll(m[2]);
    if (r.status === "pending") return json({ status: "pending" });
    if (r.status === "failed") {
      // failed try-ons are refunded by Clothsy; refund the visitor's allowance once
      if ((await incr(`refunded:${job}`, 86400)) === 1) await refund("tryon", v);
      return json({ status: "failed", code: r.code, error: r.message });
    }
    return json({
      status: "success",
      image: r.image.toString("base64"),
      contentType: r.contentType,
      nextRef: r.nextRef,
      nextRefExpiresAt: r.nextRefExpiresAt,
    });
  } catch (e) {
    if (e instanceof EngineError) return json({ status: "error", error: e.message, code: e.code, retry: e.retryable }, e.status);
    return errorResponse(e);
  }
}
