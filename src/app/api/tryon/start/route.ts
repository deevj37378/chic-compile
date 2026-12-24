/**
 * Start one try-on step. Clothsy returns a job id to poll; the backup engine (FASHN on a
 * free Space) runs inside this request and returns the image directly.
 */
import { checkGarment, checkPerson, requireSafeRef } from "@/lib/server/safety";
import { BLOCKED_GARMENT, blockedGarmentName } from "@/lib/safety/text";
import { cleanImage, errorResponse, fromDataUrl, HttpError, json, readJSON, sameOrigin, visitor } from "@/lib/server/http";
import { engine, EngineError, type GarmentSlot, type StartParams } from "@/lib/server/tryon";
import { gate, refund, spend } from "@/lib/server/limits";

export const maxDuration = 300;

interface Body {
  engine?: string;
  person?: { ref?: string; token?: string; image?: string };
  garment?: { ref?: string; image?: string };
  title?: string;
  slot?: string;
  key?: string;
  consent?: boolean;
}

const SLOTS: GarmentSlot[] = ["top", "bottom", "one-piece", "outer"];
const REF = /^[A-Za-z0-9_.-]{4,400}$/;

async function side(x: Body["person"], kind: "person" | "garment", title: string): Promise<StartParams["person"]> {
  if (x?.ref && REF.test(x.ref)) {
    requireSafeRef(kind, x.ref, x.token);
    return { ref: x.ref };
  }
  if (x?.image) {
    const img = await cleanImage(fromDataUrl(x.image), { maxSide: kind === "person" ? 1600 : 1280, minSide: 160, format: "jpeg" });
    const small = await cleanImage(img.buf, { maxSide: 768, minSide: 64, format: "jpeg", quality: 85 });
    const ok = kind === "person" ? await checkPerson(small.buf, "result") : await checkGarment(small.buf, title);
    if (!ok.ok) throw new HttpError(422, ok.message, "NOT_ALLOWED", { reason: ok.reason });
    return { bytes: img.buf };
  }
  throw new HttpError(400, `Missing the ${kind} image.`);
}

export async function POST(request: Request) {
  const v = visitor(request);
  const headers: Record<string, string> = v.setCookie ? { "set-cookie": v.setCookie } : {};
  let spent: "tryon" | "gpu" | null = null;
  try {
    sameOrigin(request);
    const b = await readJSON<Body>(request);
    if (b.consent !== true) throw new HttpError(403, "Please confirm you are an adult and this is your own photo first.", "CONSENT_REQUIRED");
    const slot = SLOTS.includes(b.slot as GarmentSlot) ? (b.slot as GarmentSlot) : "top";
    const key = String(b.key ?? "");
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new HttpError(400, "Missing request key.");
    const e = engine(b.engine);
    if (!e.configured()) throw new HttpError(503, `${e.label} is not set up on this server.`, "NOT_CONFIGURED");
    // no access code (or switched off): refuse before any photo is checked or sent anywhere
    gate(e.id === "clothsy" ? "tryon" : "gpu", v);
    const title = String(b.title ?? "Garment").replace(/[^\p{L}\p{N} ,.'()&/-]/gu, "").slice(0, 120) || "Garment";
    if (blockedGarmentName(title)) throw new HttpError(422, BLOCKED_GARMENT, "NOT_ALLOWED", { reason: "name" });
    const params: StartParams = {
      person: await side(b.person, "person", title),
      garment: await side(b.garment, "garment", title),
      title,
      slot,
      key,
    };
    const kind = e.id === "clothsy" ? "tryon" : "gpu";
    await spend(kind, v);
    spent = kind; // only after it was really counted, so a refusal is never "refunded"
    const t0 = Date.now();
    const r = await e.start(params);
    if ("status" in r) {
      if (r.status === "success") {
        // shown only after the modesty check (FASHN answers at once)
        const small = await cleanImage(r.image, { maxSide: 768, minSide: 64, format: "jpeg", quality: 85 });
        const ok = await checkPerson(small.buf, "result");
        if (!ok.ok) {
          await refund(spent, v);
          return json({ job: `${e.id}:done`, status: "blocked", error: "This result could not be shown." }, 200, headers);
        }
      }
      if (r.status === "success") return json({ job: `${e.id}:done`, status: "success", image: r.image.toString("base64"), contentType: r.contentType, engineMs: Date.now() - t0 }, 200, headers);
      if (r.status === "failed") {
        await refund(spent, v);
        return json({ job: `${e.id}:done`, status: "failed", code: r.code, error: r.message }, 200, headers);
      }
    }
    return json({ job: `${e.id}:${r.job}`, status: "pending" }, 202, headers);
  } catch (err) {
    if (err instanceof EngineError) {
      // nothing was charged by the engine: give the visitor's allowance back
      if (spent) await refund(spent, v);
      return json({ error: err.message, code: err.code, retry: err.retryable, retryAfter: err.retryAfter }, err.status, headers);
    }
    if (spent && !(err instanceof HttpError && err.status === 429)) await refund(spent, v);
    return errorResponse(err);
  }
}
