/**
 * Making the views that let the figure turn. Runs one view at a time, keeps going when the
 * visitor changes room, and resumes after a refresh (progress is saved in IndexedDB).
 * Cached by the try-on image: the same look is never generated twice.
 */
import { all, del, put } from "../closet/db";
import { listGarments } from "../closet/db";
import type { TryOnStep } from "../model";
import { dataUrl } from "../tryon/client";
import { getTurnSet, saveTurnSet, type TurnSet } from "./client";
import { getApp, refreshQuota, setApp } from "../app/state";
import { one } from "../closet/db";

/** Angles generated, chosen after looking at each one closely (see PROGRESS.md, realism test 3).
 * −45 and −90 are these views mirrored. */
export const TURN_ANGLES = [45, 90];
export const TURN_MAX = 90;

export interface TurnJob {
  id: string;
  key: string;
  done: { deg: number; image: Blob }[];
  angles: number[];
  error?: string;
  startedAt: number;
}

export type TurnStatus = { key: string; done: number; total: number; error?: string; running: boolean } | null;
let status: TurnStatus = null;
const listeners = new Set<() => void>();
export const turnStatus = () => status;
export function onTurnStatus(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
function set(s: TurnStatus) {
  status = s;
  listeners.forEach((l) => l());
}

let running: Promise<void> | null = null;

export async function startTurnaround(step: TryOnStep): Promise<void> {
  if (await getTurnSet(step.key)) return;
  if (running) return running;
  const old = await one<TurnJob>("jobs", `turn:${step.key}`);
  const job: TurnJob = old && old.angles.join() === TURN_ANGLES.join() ? old : { id: `turn:${step.key}`, key: step.key, done: [], angles: TURN_ANGLES, startedAt: Date.now() };
  running = run(job, step).finally(() => (running = null));
  return running;
}

async function run(job: TurnJob, step: TryOnStep) {
  job.error = undefined;
  const closet = await listGarments();
  const outfit = getApp()
    .outfit.garmentIds.map((id) => closet.find((g) => g.id === id))
    .filter(Boolean)
    .map((g) => `${g!.colour} ${g!.name}`.trim())
    .join("; ");
  const image = await dataUrl(step.image, 1024, 0.92);
  await put("jobs", job);
  let waits = 0;
  for (let i = 0; i < job.angles.length; i++) {
    const deg = job.angles[i];
    if (job.done.some((d) => d.deg === deg)) continue;
    set({ key: job.key, done: job.done.length, total: job.angles.length, running: true });
    let r: Response;
    try {
      r = await fetch("/api/turn", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image, deg, outfit, consent: true }) });
    } catch {
      job.error = "Could not reach the server. The views made so far are kept; try again to continue.";
      break;
    }
    const j = await r.json().catch(() => ({}));
    if (r.status === 429 && j.code === "RATE_LIMITED" && waits++ < 3) {
      // a per-minute limit: wait for the next minute, then make the same view
      await new Promise((res) => setTimeout(res, 61_000 - (Date.now() % 60_000)));
      i--;
      continue;
    }
    if (!r.ok) {
      job.error = j.error ?? "The turning view could not be made.";
      break;
    }
    const bin = atob(j.image);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    job.done.push({ deg, image: new Blob([u], { type: j.contentType }) });
    await put("jobs", job);
    refreshQuota();
  }
  if (job.done.length === job.angles.length) {
    const mirrored = await Promise.all(job.done.map(async (d) => ({ deg: -d.deg, image: await mirror(d.image) })));
    const ts: TurnSet = {
      key: job.key,
      method: "FLUX.2 klein 4B views from the try-on image; the far side mirrored",
      frames: [...job.done, ...mirrored, { deg: 0, image: step.image }].sort((a, b) => a.deg - b.deg),
      maxDeg: TURN_MAX,
      createdAt: Date.now(),
    };
    await saveTurnSet(ts);
    await del("jobs", job.id);
    set({ key: job.key, done: job.done.length, total: job.angles.length, running: false });
  } else {
    await put("jobs", job);
    set({ key: job.key, done: job.done.length, total: job.angles.length, running: false, error: job.error });
  }
}

/** After a refresh: carry on with any unfinished turning job for the look on screen. */
export async function resumeTurnJobs() {
  const jobs = await all<TurnJob>("jobs").catch(() => []);
  for (const j of jobs) {
    if (!j.id.startsWith("turn:")) continue;
    const step = await one<TryOnStep>("tryons", j.key);
    if (!step) {
      await del("jobs", j.id);
      continue;
    }
    if (!j.error) startTurnaround(step);
    else set({ key: j.key, done: j.done.length, total: j.angles.length, running: false, error: j.error });
  }
}

async function mirror(b: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(b);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext("2d")!;
  g.translate(bmp.width, 0);
  g.scale(-1, 1);
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return c.convertToBlob({ type: "image/png" });
}
