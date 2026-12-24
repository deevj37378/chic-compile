/**
 * What making the figure is doing right now, for the "Making your figure" panel: the stage,
 * and bytes downloaded while a model is fetched the first time. One shared store, because the
 * models are shared by every caller.
 */
import { useSyncExternalStore } from "react";

export type FigureStage = "idle" | "models" | "finding" | "remover" | "cutting" | "finishing" | "done";
export interface FigureProgress {
  stage: FigureStage;
  /** bytes for the model downloads in progress (first use only) */
  loaded: number;
  total: number;
}

let state: FigureProgress = { stage: "idle", loaded: 0, total: 0 };
const subs = new Set<() => void>();
const downloads = new Map<string, { loaded: number; total: number }>();

export function setFigureStage(stage: FigureStage) {
  state = { ...state, stage };
  subs.forEach((f) => f());
}

/** Report one file's download; totals add up across files. */
export function reportDownload(file: string, loaded: number, total: number) {
  downloads.set(file, { loaded, total });
  let l = 0,
    t = 0;
  downloads.forEach((d) => ((l += d.loaded), (t += d.total)));
  state = { ...state, loaded: l, total: t };
  subs.forEach((f) => f());
}

export const getFigureProgress = () => state;
export function useFigureProgress() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => state,
    () => state,
  );
}

/** fetch with download progress, for model files */
export async function fetchWithProgress(url: string, label = url): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`Could not download ${label} (${r.status}).`);
  const total = Number(r.headers.get("content-length")) || 0;
  const reader = r.body.getReader();
  const parts: Uint8Array[] = [];
  let loaded = 0;
  reportDownload(label, 0, total);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    reportDownload(label, loaded, Math.max(total, loaded));
  }
  const out = new Uint8Array(loaded);
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.length));
  return out;
}

/** a breath for the page between heavy steps, so it stays responsive */
export const yieldToPage = () => new Promise<void>((r) => setTimeout(r, 0));
