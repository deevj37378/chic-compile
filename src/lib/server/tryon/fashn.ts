/**
 * FASHN VTON 1.5 (Apache-2.0) on its free Hugging Face Space, the backup engine.
 * Runs inside the request (the Space call is synchronous), so start() returns the result.
 * Output is 576x864: smaller than Clothsy's, which the app tells the visitor.
 */
import "server-only";
import { callSpace, fetchResult, fileArg, QuotaError } from "@/lib/figure/spaces";
import { EngineError, type GarmentSlot, type PollResult, type StartParams, type TryOnEngine } from "./types";

export const FASHN_SPACE = "fashn-ai/fashn-vton-1.5";

const CATEGORY: Record<GarmentSlot, "tops" | "bottoms" | "one-pieces"> = {
  top: "tops",
  outer: "tops",
  bottom: "bottoms",
  "one-piece": "one-pieces",
};

export const fashn: TryOnEngine = {
  id: "fashn",
  label: "FASHN VTON 1.5 (backup)",
  configured: () => process.env.DISABLE_HF !== "1", // a public Space; HF_TOKEN only raises the free GPU allowance

  async start(p: StartParams) {
    if (!("bytes" in p.person) || !("bytes" in p.garment)) throw new EngineError("INVALID_REQUEST", "The backup engine needs the images themselves.", 400);
    let data: unknown[];
    try {
      data = await callSpace(
        FASHN_SPACE,
        "/try_on",
        {
          person_image: fileArg(p.person.bytes, "image/jpeg"),
          garment_image: fileArg(p.garment.bytes, "image/jpeg"),
          category: CATEGORY[p.slot],
          garment_photo_type: "flat-lay",
          num_timesteps: 30,
          guidance_scale: 1.5,
          seed: 42,
          segmentation_free: true,
        },
        1,
      );
    } catch (e) {
      if (e instanceof QuotaError)
        throw new EngineError("GPU_QUOTA", "The free GPU allowance for the backup engine is used up for today. It resets within 24 hours.", 429);
      throw new EngineError("UNAVAILABLE", "The backup try-on engine did not answer. Try again in a minute.", 503, true);
    }
    const image = await fetchResult(data[0]);
    const result: PollResult = { status: "success", image, contentType: image[0] === 0x89 ? "image/png" : "image/jpeg" };
    return { job: "done", ...result };
  },

  async poll(): Promise<PollResult> {
    return { status: "failed", code: "NOT_FOUND", message: "Backup try-ons finish in one step." };
  },
};
