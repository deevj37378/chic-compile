/** Poll a try-on. On success the image comes back in the reply, byte for byte as the engine made it. */
import { cleanImage, errorResponse, HttpError, json, visitor } from "@/lib/server/http";
import { checkPerson, safeRef } from "@/lib/server/safety";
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
    // nobody is ever shown undressed: the result is checked before it leaves the server.
    // If the check says no, the picture is never sent. If the check cannot run right now, the picture
    // stays at the engine (24 h) and the browser asks again: a finished try-on is not thrown away.
    let ok = false;
    let unchecked = false;
    try {
      const small = await cleanImage(r.image, { maxSide: 768, minSide: 64, format: "jpeg", quality: 85 });
      const c = await checkPerson(small.buf, "result");
      ok = c.ok;
      unchecked = !c.ok && c.reason === "unchecked";
    } catch {
      ok = false;
    }
    if (unchecked) return json({ status: "pending", checking: true });
    if (!ok) {
      if ((await incr(`refunded:${job}`, 86400)) === 1) await refund("tryon", v);
      return json({ status: "blocked", error: "This result could not be shown." });
    }
    const next = await r.next; // ran alongside the check
    return json({
      status: "success",
      image: r.image.toString("base64"),
      contentType: r.contentType,
      nextRef: next?.ref,
      nextToken: next ? safeRef("person", next.ref) : undefined,
      nextRefExpiresAt: next?.expiresAt,
    });
  } catch (e) {
    if (e instanceof EngineError) return json({ status: "error", error: e.message, code: e.code, retry: e.retryable }, e.status);
    return errorResponse(e);
  }
}
