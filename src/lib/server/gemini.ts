/**
 * Server-side Gemini calls. The key is read from the environment and never logged,
 * returned or sent to the browser.
 */
import "server-only";

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";
/** free on the free tier (checked 22 Dec 2026) */
export const VISION_MODELS = ["gemini-4-hydrogen", "gemini-helium"];

export class GeminiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: "daily-limit",
  ) {
    super(message);
  }
}

export const hasGeminiKey = () => !!process.env.GEMINI_API_KEY;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One JSON answer from a free Gemini model. Retries "overloaded" answers (503) with
 * backoff, then tries the next free model, all within `deadlineMs`.
 */
export async function generateJSON<T>(
  parts: unknown[],
  schema: unknown,
  opts: { models?: string[]; attemptMs?: number; deadlineMs?: number } = {},
): Promise<T> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiError("Tagging is not set up on this server.", 503);
  const deadline = Date.now() + (opts.deadlineMs ?? 55000);
  let lastStatus = 502;
  let busy = false;
  let limited: "minute" | "day" | null = null;
  for (const model of opts.models ?? VISION_MODELS) {
    let thinking: object | undefined = { thinkingLevel: "low" };
    let timeouts = 0;
    for (let attempt = 0; attempt < 3; attempt++) {
      const left = deadline - Date.now();
      if (left < 3000) break;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), Math.min(opts.attemptMs ?? 28000, left));
      try {
        const res = await fetch(`${BASE}/${model}:generateContent`, {
          method: "POST",
          signal: ctrl.signal,
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0.2, ...(thinking ? { thinkingConfig: thinking } : {}) },
          }),
        });
        if (res.status === 429) {
          // this model's free quota is used up: try the next free model
          const body = await res.text().catch(() => "");
          limited = /PerDay/i.test(body) ? (limited === "minute" ? "minute" : "day") : "minute";
          console.warn(`gemini ${model} free quota reached (${limited})`);
          break;
        }
        if (res.status === 400 && thinking) {
          thinking = undefined; // this model does not take a thinking level
          attempt--;
          continue;
        }
        if (!res.ok) {
          lastStatus = res.status;
          busy ||= res.status === 503;
          console.warn(`gemini ${model} answered HTTP ${res.status}`);
          if (res.status === 503 || res.status >= 500) {
            await sleep(1200 * (attempt + 1));
            continue;
          }
          break;
        }
        const j = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
        const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
        return JSON.parse(text) as T;
      } catch (e) {
        if (e instanceof GeminiError) throw e;
        lastStatus = (e as Error).name === "AbortError" ? 504 : 502;
        busy = true;
        console.warn(`gemini ${model} failed: ${(e as Error).name}`);
        if ((e as Error).name === "AbortError" && ++timeouts >= 2) break; // slow today: try the next model
      } finally {
        clearTimeout(timer);
      }
    }
  }
  // a slow or busy model can still succeed later, so say that before blaming a limit
  if (busy) throw new GeminiError("Google’s tagging service is busy or slow right now. Try again in a minute.", 503);
  if (limited === "day") throw new GeminiError("Today’s free tagging allowance is used up. Tag pieces by hand for now; it resets tomorrow.", 429, "daily-limit");
  if (limited === "minute") throw new GeminiError("The free tagging limit is reached for the moment. Wait a minute and try again.", 429);
  throw new GeminiError(lastStatus === 504 ? "Gemini took too long to answer. Try again." : "Gemini could not tag this photo. Try again.", lastStatus);
}

/** Very small in-memory limiter (per server instance), so one visitor cannot drain the free quota. */
const hits = new Map<string, number[]>();
export function rateLimited(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= max) {
    hits.set(key, list);
    return true;
  }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return false;
}
