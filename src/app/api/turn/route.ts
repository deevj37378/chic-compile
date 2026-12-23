/** Make one view of a person from another angle (for turning). Body: { image (data URL), deg, outfit }. */
import { cleanImage, errorResponse, fromDataUrl, HttpError, json, readJSON, sameOrigin, verify, visitor } from "@/lib/server/http";
import { refund, spend } from "@/lib/server/limits";
import { makeView, turnEngine } from "@/lib/server/turn";
import { checkPerson } from "@/lib/server/safety";

export const maxDuration = 300;

function hfUserToken(request: Request) {
  const raw = (request.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith("cc_hf="));
  const v = raw ? verify(decodeURIComponent(raw.slice(6))) : null;
  return v ?? undefined;
}

export async function POST(request: Request) {
  const v = visitor(request);
  let spent = false;
  try {
    sameOrigin(request);
    const b = await readJSON<{ image?: string; deg?: number; outfit?: string; consent?: boolean }>(request);
    if (b.consent !== true) throw new HttpError(403, "Consent is required.", "CONSENT_REQUIRED");
    const deg = Math.round(Number(b.deg));
    if (!Number.isFinite(deg) || deg <= 0 || deg > 90) throw new HttpError(400, "Bad angle: 1 to 90 degrees (the other side is mirrored on the device).");
    const img = await cleanImage(fromDataUrl(b.image), { maxSide: 1024, minSide: 256 });
    // only clothed people are turned, and only clothed views come back
    const inOk = await checkPerson((await cleanImage(img.buf, { maxSide: 768, minSide: 64, format: "jpeg", quality: 85 })).buf, "result");
    if (!inOk.ok) throw new HttpError(422, "This picture can't be turned.", "NOT_ALLOWED");
    const userToken = hfUserToken(request);
    // the visitor's own Hugging Face allowance is theirs to spend; ours is limited per visitor
    if (!userToken) {
      await spend("gpu", v);
      spent = true;
    }
    const t0 = Date.now();
    const out0 = await makeView(img.buf, deg, String(b.outfit ?? "").replace(/[^\p{L}\p{N} ,.'()&-]/gu, "").slice(0, 300), userToken);
    const outOk = await checkPerson((await cleanImage(out0, { maxSide: 768, minSide: 64, format: "jpeg", quality: 85 })).buf, "result");
    if (!outOk.ok) throw new HttpError(422, "This view could not be shown.", "NOT_ALLOWED");
    const out = out0;
    return json({ image: out.toString("base64"), contentType: out[0] === 0x89 ? "image/png" : "image/jpeg", ms: Date.now() - t0, engine: turnEngine(), usedOwnAllowance: !!userToken }, 200, v.setCookie ? { "set-cookie": v.setCookie } : {});
  } catch (e) {
    if (spent && !(e instanceof HttpError && e.code === "RATE_LIMITED")) await refund("gpu", v);
    return errorResponse(e);
  }
}
