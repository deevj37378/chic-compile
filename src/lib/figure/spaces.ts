/**
 * Calls to free Hugging Face Spaces. Server-side only: the token comes from the
 * environment and is never logged or sent to the browser.
 */
import { Client, handle_file } from "@gradio/client";

export class QuotaError extends Error {
  constructor(space: string, detail: string) {
    super(`The free Hugging Face GPU quota for ${space} is used up. Try again later. (${detail.slice(0, 140)})`);
    this.name = "QuotaError";
  }
}

const token = () => (process.env.HF_TOKEN || undefined) as `hf_${string}` | undefined;

function isQuota(msg: string) {
  return /quota|exceeded your gpu|zerogpu|too many requests|429/i.test(msg);
}

/** Call a Space endpoint, retrying transient failures and turning quota errors into QuotaError. */
export async function callSpace(space: string, endpoint: string, payload: Record<string, unknown>, retries = 2) {
  if (process.env.DISABLE_HF === "1") throw new Error("Hugging Face calls are switched off on this server (DISABLE_HF=1).");
  let last: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const app = await Client.connect(space, { token: token() });
      const r = await app.predict(endpoint, payload);
      return r.data as unknown[];
    } catch (e) {
      last = e;
      const msg = e instanceof Error ? e.message : JSON.stringify(e);
      if (isQuota(msg)) throw new QuotaError(space, msg);
      if (attempt < retries) await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
    }
  }
  throw last instanceof Error ? last : new Error(`Space ${space} failed: ${JSON.stringify(last).slice(0, 200)}`);
}

export const fileArg = (buf: Buffer, type = "image/png") => handle_file(new Blob([new Uint8Array(buf)], { type }));

/** Download a file a Space returned (fetching the link directly; the client's own download can stall). */
export async function fetchResult(ref: unknown): Promise<Buffer> {
  const url = typeof ref === "string" ? ref : (ref as { url?: string })?.url;
  if (!url || !url.startsWith("http")) throw new Error("Space returned no downloadable file");
  const t = token();
  const res = await fetch(url, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
  if (!res.ok) throw new Error(`Downloading a Space result failed with HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
