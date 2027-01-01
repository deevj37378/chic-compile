/**
 * Try-on in the browser: prepares images, uploads them ahead of time, builds an outfit
 * one layer at a time (bottom, then top, then outer layer), caches every step, polls
 * often at first (see pace.ts), measures how long each part takes and checks each result.
 */
import { localiseReset } from "@/lib/reset";
import { getApp } from "@/lib/app/state";
import { dressTitle, garmentTitle } from "./judge";
import { pollDelay } from "./pace";
import { getMeta, one, patch, put, setMeta } from "../closet/db";
import { hasPhotoConsent } from "../consent";
import type { Garment } from "../closet/types";
import type { Person, Timings, TryOnCheck, TryOnStep } from "../model";
import { LAYER_ORDER, SLOT_OF, tryOnSlot } from "../outfits/rules";

export type Engine = "clothsy" | "fashn";

/* --------------------------------- helpers --------------------------------- */

export async function sha256(blob: Blob | string) {
  const data = typeof blob === "string" ? new TextEncoder().encode(blob) : new Uint8Array(await blob.arrayBuffer());
  const d = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^A-Za-z0-9_-]/g, "");
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), rej(new DOMException("Cancelled", "AbortError"))), { once: true });
  });

export async function decode(blob: Blob) {
  return createImageBitmap(blob, { imageOrientation: "from-image" });
}

export function canvasOf(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

export function canvasBlob(c: HTMLCanvasElement, type = "image/jpeg", q = 0.9): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Could not encode the image"))), type, q));
}

/** A resized JPEG data URL (for checks: small and fast to send). */
export async function dataUrl(blob: Blob, maxSide = 768, q = 0.85): Promise<string> {
  const bmp = await decode(blob);
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = canvasOf(Math.round(bmp.width * s), Math.round(bmp.height * s));
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c.toDataURL("image/jpeg", q);
}

/** The garment as the engine likes it: on plain white, centred with a margin, JPEG. */
export async function garmentImage(g: Garment): Promise<Blob> {
  const bmp = await decode(g.image);
  const max = 1024;
  const s = Math.min(max / Math.max(bmp.width, bmp.height), 2.5);
  const w = Math.round(bmp.width * s),
    h = Math.round(bmp.height * s);
  const pad = Math.round(Math.max(w, h) * 0.08);
  const c = canvasOf(w + pad * 2, h + pad * 2);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, pad, pad, w, h);
  bmp.close();
  return canvasBlob(c, "image/jpeg", 0.92);
}

export async function garmentHash(g: Garment) {
  if (g.hash) return g.hash;
  const h = await sha256(g.image);
  await patch<Garment>("garments", g.id, { hash: h }).catch(() => {});
  return h;
}

/* --------------------------------- errors ---------------------------------- */

export class TryOnError extends Error {
  code: string;
  retry: boolean;
  status: number;
  constructor(message: string, code: string, retry = false, status = 0) {
    super(message);
    this.code = code;
    this.retry = retry;
    this.status = status;
  }
}

async function call<T>(url: string, init: RequestInit, signal?: AbortSignal): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { ...init, signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new TryOnError(navigator.onLine === false ? "You are offline. Your outfit is kept; try again when you are back online." : "Could not reach the server. Try again.", "OFFLINE", true);
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok && r.status !== 202) throw new TryOnError(localiseReset(j.error ?? `The server answered ${r.status}.`, j.resetAt), j.code ?? `HTTP_${r.status}`, !!j.retry || r.status >= 500, r.status);
  return j as T;
}

/* ------------------------------ uploads (refs) ------------------------------ */

interface Ref {
  ref: string;
  /** the server's signed note that this picture passed the safety check */
  token: string;
  expiresAt: string;
}
type RefExtra = { source?: "result"; title?: string };

/** Upload once, reuse for 24 hours (minus a margin). Concurrent asks for the same image share one upload. */
const inflight = new Map<string, Promise<Ref>>();
export function refFor(kind: "person" | "garment", hash: string, blob: () => Promise<Blob>, signal?: AbortSignal, force = false, extra: RefExtra = {}): Promise<Ref> {
  const k = `${kind}:${hash}:${force}`;
  const running = inflight.get(k);
  if (running) return running;
  const p = uploadRef(kind, hash, blob, signal, force, extra).finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}
async function uploadRef(kind: "person" | "garment", hash: string, blob: () => Promise<Blob>, signal?: AbortSignal, force = false, extra: RefExtra = {}): Promise<Ref> {
  const key = `ref:v2:${hash}`;
  const cached = force ? undefined : await getMeta<Ref>(key);
  if (cached?.token && Date.parse(cached.expiresAt) - Date.now() > 20 * 60_000) return cached;
  const body = await blob();
  const q = new URLSearchParams({ kind, ...(extra.source ? { source: extra.source } : {}), ...(extra.title ? { title: extra.title.slice(0, 120) } : {}) });
  const r = await call<Ref>(`/api/tryon/upload?${q}`, { method: "POST", body, headers: { "content-type": body.type || "image/jpeg", ...(kind === "person" ? { "x-consent": "adult-own-photo" } : {}) } }, signal);
  await setMeta(key, { ref: r.ref, token: r.token, expiresAt: r.expiresAt });
  return r;
}

/** Live try-ons are possible for this visitor, and they agreed to where photos go. */
async function mayPrepare() {
  const q = getApp().quota;
  return !!q && !q.tryonOff && q.remaining.tryon > 0 && (await hasPhotoConsent());
}

/** Start uploading the person photo the moment it is chosen, so the first try-on starts sooner. */
export async function preupload(p: Person) {
  // otherwise the photo stays here
  if (!(await mayPrepare())) return null;
  return refFor("person", p.hash, async () => p.prepared).catch(() => null);
}

/** The same for clothes picked for an outfit: each is checked and uploaded while the visitor is still choosing. */
export async function prepareGarments(garments: Garment[]) {
  const wear = garments.filter((g) => tryOnSlot(g.type));
  if (!wear.length || !(await mayPrepare())) return;
  await Promise.all(wear.map(async (g) => refFor("garment", await garmentHash(g), () => garmentImage(g), undefined, false, { title: layerTitle(g) }).catch(() => null)));
}

const slotOf = (g: Garment) => ((g.shop?.pieces ?? 1) > 1 ? "one-piece" : (tryOnSlot(g.type) ?? "top")); // a set shown in one picture (a suit) is tried on as one outfit
/** The exact garment, e.g. "Navy athletic shorts, above the knee (bottoms)". */
function layerTitle(g: Garment) {
  const slot = slotOf(g);
  if (g.type === "dress" && slot === "one-piece") return dressTitle(g);
  return `${garmentTitle(g)} (${slot === "one-piece" ? "one-piece" : slot === "bottom" ? "bottoms" : slot === "outer" ? "outer layer, worn over the top" : "top"})`;
}

/* --------------------------------- one step -------------------------------- */

interface StartReply {
  job: string;
  status: "pending" | "success" | "failed" | "blocked";
  image?: string;
  contentType?: string;
  code?: string;
  error?: string;
}
interface PollReply {
  /** the image is made, but its safety check could not run yet: ask again */
  checking?: boolean;
  status: "pending" | "success" | "failed" | "error" | "blocked";
  image?: string;
  contentType?: string;
  nextRef?: string;
  nextToken?: string;
  nextRefExpiresAt?: string;
  code?: string;
  error?: string;
}

function b64Blob(b64: string, type: string) {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type });
}

async function size(blob: Blob) {
  const b = await decode(blob);
  const r = { width: b.width, height: b.height };
  b.close();
  return r;
}

export interface StepInput {
  engine: Engine;
  person: Person;
  garment: Garment;
  /** base image for this layer: the person photo, or the previous step */
  base: { kind: "person" } | { kind: "step"; step: TryOnStep };
  signal?: AbortSignal;
  /** a different idempotency key forces a fresh result (used for the one automatic retry) */
  attempt?: number;
}

export async function stepKey(engine: Engine, base: string, gHash: string, attempt = 0) {
  return sha256(`${engine}|${base}|${gHash}|v1${attempt ? `|retry${attempt}` : ""}`);
}

export const BLOCKED_RESULT = "This result could not be shown. Your last outfit is kept.";

/** Run one layer, or return it from the cache. */
export async function runStep(inp: StepInput): Promise<{ step: TryOnStep; cached: boolean }> {
  const { engine, person, garment, signal } = inp;
  const gHash = await garmentHash(garment);
  const base = inp.base.kind === "person" ? person.hash : inp.base.step.key;
  const key = await stepKey(engine, base, gHash, inp.attempt);
  const hit = await one<TryOnStep>("tryons", key);
  if (hit) return { step: hit, cached: true };

  const slot = slotOf(garment);
  const title = layerTitle(garment);
  const t0 = performance.now();
  let reply: StartReply;
  let uploadMs = 0;
  const idem = (await sha256(`${key}|${uid()}`)).slice(0, 40);

  // a try-on that was started but never shown (the page closed, the check was busy) is picked up again, free
  const jobKey = `job:${key}`;
  const kept = engine === "clothsy" ? await getMeta<{ job: string; at: number } | null>(jobKey).catch(() => null) : null;

  if (kept && Date.now() - kept.at < 20 * 3600_000) {
    reply = { job: kept.job, status: "pending" };
  } else if (engine === "clothsy") {
    const tu = performance.now();
    const startWith = async (force: boolean) => {
      // both pictures are checked and uploaded at the same time
      const person$ =
        inp.base.kind === "person"
          ? refFor("person", person.hash, async () => person.prepared, signal, force)
          : inp.base.step.nextRef && inp.base.step.nextToken && !force && Date.parse(inp.base.step.nextRefExpiresAt ?? "") - Date.now() > 20 * 60_000
            ? { ref: inp.base.step.nextRef, token: inp.base.step.nextToken }
            : refFor("person", inp.base.step.key, async () => (inp.base.kind === "step" ? inp.base.step.image : person.prepared), signal, force, { source: "result" });
      const [personRef, gRef] = await Promise.all([person$, refFor("garment", gHash, () => garmentImage(garment), signal, force, { title })]);
      uploadMs = Math.round(performance.now() - tu);
      return call<StartReply>("/api/tryon/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ engine, person: { ref: personRef.ref, token: personRef.token }, garment: { ref: gRef.ref, token: gRef.token }, title, slot, key: idem, consent: true }) }, signal);
    };
    try {
      reply = await startWith(false);
    } catch (e) {
      // an uploaded id expired early: upload again once
      if (e instanceof TryOnError && (e.code === "INVALID_IMAGE_ID" || e.status === 410)) reply = await startWith(true);
      else throw e;
    }
    if (reply.status === "pending") await setMeta(jobKey, { job: reply.job, at: Date.now() }).catch(() => {});
  } else {
    const baseBlob = inp.base.kind === "person" ? person.prepared : inp.base.step.image;
    reply = await call<StartReply>(
      "/api/tryon/start",
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ engine, person: { image: await dataUrl(baseBlob, 1600, 0.92) }, garment: { image: await dataUrl(await garmentImage(garment), 1024, 0.92) }, title, slot, key: idem, consent: true }) },
      signal,
    );
  }

  let image: Blob | null = null;
  let contentType = "image/jpeg";
  let nextRef: string | undefined;
  let nextToken: string | undefined;
  let nextRefExpiresAt: string | undefined;
  if (reply.status === "blocked") throw new TryOnError(BLOCKED_RESULT, "BLOCKED");
  if (reply.status === "failed") throw new TryOnError(reply.error ?? "The try-on did not work.", reply.code ?? "TRYON_FAILED");
  if (reply.status === "success" && reply.image) {
    contentType = reply.contentType ?? contentType;
    image = b64Blob(reply.image, contentType);
  } else {
    const deadline = Date.now() + 180_000;
    let transient = 0;
    let checking = false;
    for (let n = 0; !image; n++) {
      await sleep(checking ? 5000 : pollDelay(n), signal);
      if (checking && Date.now() > deadline - 90_000) throw new TryOnError("The try-on is finished, but the safety check is busy. Press Try again in a minute: it carries on from here and uses no new try-on.", "CHECK_BUSY", true);
      if (Date.now() > deadline) throw new TryOnError("The try-on is taking much longer than usual. It may still finish; try again in a minute (you will not be charged twice).", "TRYON_TIMEOUT", true);
      let p: PollReply;
      try {
        p = await call<PollReply>(`/api/tryon/status?job=${encodeURIComponent(reply.job)}`, { cache: "no-store" }, signal);
      } catch (e) {
        if (e instanceof TryOnError && e.retry && ++transient < 5) continue;
        if (e instanceof TryOnError && e.code === "NOT_FOUND") await setMeta(jobKey, null).catch(() => {});
        throw e;
      }
      checking = !!p.checking;
      if (p.status === "pending") continue;
      if (p.status !== "error") await setMeta(jobKey, null).catch(() => {});
      if (p.status === "blocked") throw new TryOnError(BLOCKED_RESULT, "BLOCKED");
      if (p.status !== "success" || !p.image) throw new TryOnError(p.error ?? "The try-on did not work.", p.code ?? "TRYON_FAILED", p.status === "error");
      contentType = p.contentType ?? contentType;
      image = b64Blob(p.image, contentType);
      nextRef = p.nextRef;
      nextToken = p.nextToken;
      nextRefExpiresAt = p.nextRefExpiresAt;
    }
  }
  const engineMs = Math.round(performance.now() - t0);
  const step: TryOnStep = {
    key,
    engine,
    base,
    personId: person.id,
    garmentId: garment.id,
    garmentHash: gHash,
    image,
    contentType,
    ...(await size(image)),
    timings: { engineMs, uploadMs },
    nextRef,
    nextToken,
    nextRefExpiresAt,
    createdAt: Date.now(),
  };
  await put("tryons", step);
  return { step, cached: false };
}

/* --------------------------------- checks ---------------------------------- */

export async function checkStep(step: TryOnStep, person: Person, garment: Garment, earlier: Garment[], signal?: AbortSignal): Promise<TryOnCheck> {
  if (step.check) return step.check;
  const t0 = performance.now();
  const body = {
    person: await dataUrl(person.prepared, 768),
    garment: await dataUrl(await garmentImage(garment), 640),
    result: await dataUrl(step.image, 1024),
    garmentName: garmentTitle(garment),
    garmentType: garment.type,
    previous: earlier.map((g) => `${g.colour} ${g.name}`.trim()),
  };
  const r = await call<Omit<TryOnCheck, "model" | "ms"> & { ms: number }>("/api/check/tryon", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, signal);
  const check: TryOnCheck = { ...r, model: "gemini", ms: Math.round(performance.now() - t0) };
  await patch<TryOnStep>("tryons", step.key, { check });
  return check;
}

/* --------------------------------- outfits --------------------------------- */

/** Wearable layers in try-on order; shoes, bags and jewellery are returned separately. */
export function layerOrder(garments: Garment[]) {
  const wear = garments.filter((g) => tryOnSlot(g.type));
  const extras = garments.filter((g) => !tryOnSlot(g.type));
  wear.sort((a, b) => LAYER_ORDER.indexOf(SLOT_OF[a.type]) - LAYER_ORDER.indexOf(SLOT_OF[b.type]));
  return { wear, extras };
}

/** The garments whose layer is not in the cache yet (only those need uploading). */
async function newPieces(person: Person, wear: Garment[]) {
  const out: Garment[] = [];
  let base = person.hash;
  for (const g of wear) {
    base = await stepKey("clothsy", base, await garmentHash(g));
    if (!(await one<TryOnStep>("tryons", base))) out.push(g);
  }
  return out;
}

export type OutfitEvent =
  | { type: "step-start"; index: number; garment: Garment; total: number }
  | { type: "step-image"; index: number; step: TryOnStep; cached: boolean; elapsedMs: number }
  | { type: "step-check"; index: number; step: TryOnStep; check: TryOnCheck }
  | { type: "retry"; index: number; reason: string }
  | { type: "check-error"; index: number; message: string };

export interface OutfitResult {
  steps: TryOnStep[];
  timings: Timings;
  checks: (TryOnCheck | null)[];
  /** a layer failed its check and the visitor chose to stop there (later layers were not made) */
  failedCheck: { index: number; issues: string[] } | null;
  /** layers the visitor chose to keep although their check failed */
  accepted: number[];
}

/**
 * Put an outfit on a person, always starting from their original photo, reusing any
 * layer already made (changing only the jacket does not redo the trousers).
 * Shows each layer as soon as it exists; checks run alongside and retry once.
 */
export async function runOutfit(opts: {
  engine: Engine;
  person: Person;
  garments: Garment[];
  onEvent: (e: OutfitEvent) => void;
  signal?: AbortSignal;
  /**
   * A new layer failed its check: never build the next layer on it without asking. Retry uses
   * one more try-on; without an answer the outfit stops at the last good layer.
   */
  onBadLayer?: (index: number, garment: Garment, check: TryOnCheck) => Promise<"retry" | "continue" | "stop">;
}): Promise<OutfitResult> {
  const { engine, person, onEvent, signal } = opts;
  const { wear } = layerOrder(opts.garments);
  if (!wear.length) throw new TryOnError("Pick at least one garment to wear (shoes and bags are shown beside you).", "NO_GARMENTS");
  const t0 = performance.now();
  // later layers' clothes get ready while the first layer is made
  if (engine === "clothsy") void newPieces(person, wear).then(prepareGarments).catch(() => {});
  let firstImageMs: number | undefined;
  const steps: TryOnStep[] = [];
  const attempts = new Map<number, number>();

  const results: (TryOnCheck | null)[] = [];
  const accepted: number[] = [];
  let failedCheck: OutfitResult["failedCheck"] = null;
  for (let i = 0; i < wear.length; i++) {
    onEvent({ type: "step-start", index: i, garment: wear[i], total: wear.length });
    const base: StepInput["base"] = i === 0 ? { kind: "person" } : { kind: "step", step: steps[i - 1] };
    const { step, cached } = await runStep({ engine, person, garment: wear[i], base, signal, attempt: attempts.get(i) ?? 0 });
    steps[i] = step;
    steps.length = i + 1;
    const elapsedMs = Math.round(performance.now() - t0);
    if (!cached) firstImageMs ??= elapsedMs;
    onEvent({ type: "step-image", index: i, step, cached, elapsedMs });
    // check this layer before anything is built on it
    const check = await checkStep(step, person, wear[i], wear.slice(0, i), signal)
      .then((c) => (onEvent({ type: "step-check", index: i, step, check: c }), c))
      .catch((e) => {
        if ((e as Error).name === "AbortError") throw e;
        onEvent({ type: "check-error", index: i, message: e instanceof Error ? e.message : "The automatic check could not run." });
        return null;
      });
    results[i] = check;
    results.length = i + 1;
    if (check && !check.pass) {
      const choice = opts.onBadLayer ? await opts.onBadLayer(i, wear[i], check) : "stop";
      if (choice === "retry") {
        attempts.set(i, (attempts.get(i) ?? 0) + 1);
        onEvent({ type: "retry", index: i, reason: check.issues[0] ?? "The result did not match." });
        i--;
        continue;
      }
      if (choice === "continue") accepted.push(i);
      else {
        // stop at the last good layer: the wrong one is not kept on the figure
        failedCheck = { index: i, issues: check.issues };
        steps.length = i;
        results.length = i;
        break;
      }
    }
  }
  return { steps, checks: results, failedCheck, accepted, timings: { firstImageMs, totalMs: Math.round(performance.now() - t0) } };
}

