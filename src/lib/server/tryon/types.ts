import "server-only";

export type EngineId = "clothsy" | "fashn";
/** What the garment is, so engines that need a category get the right one. */
export type GarmentSlot = "top" | "bottom" | "one-piece" | "outer";

export interface StartParams {
  /** engine image reference (uploaded id) or raw bytes */
  person: { ref: string } | { bytes: Buffer };
  garment: { ref: string } | { bytes: Buffer };
  title: string;
  slot: GarmentSlot;
  /** Idempotency key from the browser, so a retried start never runs twice */
  key: string;
}

export type PollResult =
  | { status: "pending" }
  | { status: "failed"; code: string; message: string }
  | {
      status: "success";
      /** the result exactly as the engine returned it (keeps any built-in AI label) */
      image: Buffer;
      contentType: string;
      /** the result re-uploaded to the engine (under way), ready to be the person for the next layer */
      next?: Promise<{ ref: string; expiresAt: string } | null>;
    };

export interface TryOnEngine {
  id: EngineId;
  label: string;
  configured(): boolean;
  /** Upload an already-cleaned image; returns a reference valid until expiresAt. */
  upload?(img: { buf: Buffer; type: "image/jpeg" | "image/png" }, kind: "person" | "garment"): Promise<{ ref: string; expiresAt: string }>;
  start(p: StartParams): Promise<{ job: string } | ({ job: string } & PollResult)>;
  poll(job: string): Promise<PollResult>;
}

/** A failure the visitor can act on; `code` follows the engine's documented codes. */
export class EngineError extends Error {
  code: string;
  status: number;
  retryable: boolean;
  retryAfter?: number;
  constructor(code: string, message: string, status: number, retryable = false, retryAfter?: number) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.retryAfter = retryAfter;
  }
}
