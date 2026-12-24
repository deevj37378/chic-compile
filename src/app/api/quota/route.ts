/** What this visitor has left today, plus whether each service is set up. Honest numbers only. */
import { errorResponse, json, visitor } from "@/lib/server/http";
import { durable, remaining } from "@/lib/server/limits";
import { clothsyCredits } from "@/lib/server/tryon/clothsy";
import { fashn } from "@/lib/server/tryon/fashn";

let creditsCache: { at: number; value: number | null } | null = null;

export async function GET(request: Request) {
  try {
    const v = visitor(request);
    if (!creditsCache || Date.now() - creditsCache.at > 60_000) creditsCache = { at: Date.now(), value: await clothsyCredits() };
    const [tryon, model, live, gpu] = await Promise.all([remaining("tryon", v), remaining("model", v), remaining("live", v), remaining("gpu", v)]);
    return json(
      {
        judge: v.judge,
        durable: durable(),
        clothsy: { configured: !!process.env.CLOTHSY_API_KEY, credits: creditsCache.value },
        gemini: { configured: !!process.env.GEMINI_API_KEY },
        hf: { configured: !!process.env.HF_TOKEN, enabled: process.env.DISABLE_HF !== "1" },
        // shown only when it can really run: not switched off, and GPU time left today
        backup: { available: fashn.configured() && gpu.remaining > 0 },
        tryonOff: tryon.off,
        remaining: {
          tryon: creditsCache.value === null ? tryon.remaining : Math.min(tryon.remaining, Math.max(0, creditsCache.value - (v.judge ? 0 : 5))),
          tryonLimit: tryon.limit,
          model: model.remaining,
          live: live.remaining,
          gpu: gpu.remaining,
        },
      },
      200,
      v.setCookie ? { "set-cookie": v.setCookie } : {},
    );
  } catch (e) {
    return errorResponse(e);
  }
}
