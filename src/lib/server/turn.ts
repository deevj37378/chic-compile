/**
 * Views around a person, for turning the figure. One view per call, made by FLUX.2 klein 4B
 * (Apache-2.0) from the front try-on image:
 *  - "space": the official free Hugging Face Space (black-forest-labs/FLUX.2-klein-4B), using
 *    the visitor's own Hugging Face token when they signed in, else this server's token.
 *  - "local": the same model on this machine through mflux (development or self-hosting on a Mac).
 */
import "server-only";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client, handle_file } from "@gradio/client";
import sharp from "sharp";
import { HttpError } from "./http";

export const TURN_SPACE = "black-forest-labs/FLUX.2-klein-4B";

export function viewPrompt(deg: number, outfit: string) {
  const abs = Math.abs(deg);
  // the model reliably turns in one direction only (realism test 3), so the other side is made
  // from a mirrored input and mirrored back: see makeView
  const side = "their left side (the camera moves to the right of them)";
  const view =
    abs >= 170
      ? "They are seen from directly behind: the back of the head, the back of every garment and the heels of the shoes. The face is not visible."
      : abs >= 120
        ? "They are seen from behind at an angle, a three-quarter back view; the face is turned away."
        : abs >= 80
          ? "They are seen in full profile, exactly side-on."
          : abs >= 50
            ? "They are seen in a three-quarter view."
            : "They are seen from slightly to the side, a gentle quarter turn, the face still mostly towards the camera.";
  return `Rotate the camera ${abs} degrees around the same person, towards ${side}. ${view} Same photograph style, same plain studio backdrop, same soft lighting, same camera height and distance, full body from head to shoes, same scale. Their face, hair, skin tone, body shape and height stay exactly the same. Exactly the same clothes${outfit ? `: ${outfit}` : ""}, with the same colours, pattern, length and fit. They stand naturally with arms relaxed. Photorealistic.`;
}

export const turnEngine = () => (process.env.TURN_ENGINE === "local" ? "local" : "space");

export async function makeView(image: Buffer, deg: number, outfit: string, hfToken?: string): Promise<Buffer> {
  if (deg < 0) {
    const mirrored = await sharp(image).flop().jpeg({ quality: 95 }).toBuffer();
    const out = await makeOneSide(mirrored, -deg, outfit, hfToken);
    return sharp(out).flop().png().toBuffer();
  }
  return makeOneSide(image, deg, outfit, hfToken);
}

async function makeOneSide(image: Buffer, deg: number, outfit: string, hfToken?: string): Promise<Buffer> {
  const prompt = viewPrompt(deg, outfit);
  if (turnEngine() === "local") return localView(image, prompt);
  try {
    const app = await Client.connect(TURN_SPACE, { token: (hfToken || process.env.HF_TOKEN || undefined) as `hf_${string}` | undefined });
    const r = await app.predict("/infer", {
      prompt,
      input_images: [{ image: handle_file(new Blob([new Uint8Array(image)], { type: "image/jpeg" })), caption: null }],
      mode_choice: "Distilled (4 steps)",
      seed: 7,
      randomize_seed: false,
      width: 576,
      height: 1024,
      num_inference_steps: 4,
      guidance_scale: 1.0,
      prompt_upsampling: false,
    });
    const ref = (r.data as unknown[])[0] as { url?: string } | string;
    const url = typeof ref === "string" ? ref : ref?.url;
    if (!url) throw new Error("no image");
    const res = await fetch(url, { headers: hfToken || process.env.HF_TOKEN ? { authorization: `Bearer ${hfToken || process.env.HF_TOKEN}` } : {} });
    if (!res.ok) throw new Error(`download ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  } catch (e) {
    const msg = e instanceof Error ? e.message : JSON.stringify(e);
    if (/quota|exceeded|zerogpu|runs limit|429/i.test(msg))
      throw new HttpError(429, hfToken ? "Your free Hugging Face GPU allowance is used up for today. It resets 24 hours after you first used it." : "Today's free GPU allowance for turning views is used up. The front view stays; try turning again tomorrow.", "GPU_QUOTA");
    throw new HttpError(503, "The turning service did not answer. Try again in a minute.", "UNAVAILABLE");
  }
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<void>((res, rej) => execFile(cmd, args, { env, timeout: 280_000, maxBuffer: 8 << 20 }, (err) => (err ? rej(err) : res())));
}

async function localView(image: Buffer, prompt: string): Promise<Buffer> {
  const bin = process.env.TURN_MFLUX_BIN;
  if (!bin) throw new HttpError(503, "The local turning engine is not set up (TURN_MFLUX_BIN).", "NOT_CONFIGURED");
  const dir = await mkdtemp(path.join(tmpdir(), "chic-turn-"));
  try {
    const src = path.join(dir, "front.jpg");
    const out = path.join(dir, "view.png");
    await writeFile(src, image);
    await run(bin, ["-m", "flux2-klein-4b", "-q", "8", "--image-paths", src, "--width", "576", "--height", "1024", "--steps", "4", "--seed", "7", "--prompt", prompt, "--output", out], { ...process.env, HF_HUB_OFFLINE: "1" });
    return await readFile(out);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(503, "The local turning engine failed. Check that mflux is installed.", "UNAVAILABLE");
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
