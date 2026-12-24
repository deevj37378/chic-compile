/**
 * App-wide state shared by the 3D scene, the panels and the stylist's tools.
 * A tiny external store: read with useApp(selector), change with setApp(patch).
 */
import { useSyncExternalStore } from "react";
import type { Lighting, Timings, TryOnCheck, TryOnStep } from "../model";

export type OutfitStatus = "idle" | "running" | "checking" | "done" | "error" | "cancelled";

export interface OutfitState {
  garmentIds: string[];
  /** shoes, bags, jewellery shown beside the figure */
  extraIds: string[];
  steps: TryOnStep[];
  /** index of the layer being made, while running */
  working: number | null;
  /** when the layer being made started (for the progress bar) */
  layerStartedAt?: number;
  total: number;
  status: OutfitStatus;
  message: string;
  error?: { message: string; code: string; retry: boolean };
  checks: (TryOnCheck | null)[];
  checkErrors: string[];
  failedCheck: { index: number; issues: string[] } | null;
  /** layers kept although their check failed (the visitor chose) */
  accepted?: number[];
  /** a layer failed its check: waiting for the visitor to choose */
  badLayer?: { index: number; name: string; issues: string[]; canRetry: boolean } | null;
  timings: Timings;
  engine: "clothsy" | "fashn";
  reason?: string;
  lookId?: string;
}

export interface Pointer {
  /** "collar" | "waist" | "hem" | "sleeve" | "shoulder" | "shoes" | "face" */
  part: string;
  label: string;
  at: number;
}

export interface AppState {
  personId: string | null;
  outfit: OutfitState;
  /** degrees the figure is turned from facing the viewer (−180..180) */
  turn: number;
  turnMax: number;
  /** which tab the Lookbook opens on */
  lookbookTab: "looks" | "week";
  /** which wardrobe is open in the closet (doors swing, light on, camera closer) */
  wardrobe: null | "clothes" | "accessories";
  /** bumped when the visitor touches up their cut-out, so the figure reloads */
  figureRev: number;
  /** before/after: show the original photo instead of the try-on while held */
  compareOriginal: boolean;
  lighting: Lighting;
  pointer: Pointer | null;
  /** current scroll stop: 0 hero, 1 plan, 2 closet, 3 atelier, 4 lookbook */
  stop: number;
  panel: null | "closet" | "people" | "data" | "privacy" | "buy" | "looks" | "compare" | "access";
  focusGarment: string | null;
  compareIds: string[];
  stylistOpen: boolean;
  quota: Quota | null;
}

export interface Quota {
  judge: boolean;
  durable: boolean;
  clothsy: { configured: boolean; credits: number | null };
  gemini: { configured: boolean };
  /** enabled: false when Hugging Face is switched off on this server (turning is hidden) */
  hf: { configured: boolean; enabled?: boolean };
  /** the free backup try-on is set up, switched on and has GPU time left */
  backup?: { available: boolean };
  remaining: { tryon: number; tryonLimit: number; model: number; live: number; gpu: number };
  /** try-ons off for everyone on this site, or only for visitors without the access code */
  tryonOff?: "site" | "code" | null;
}

export const emptyOutfit = (): OutfitState => ({
  garmentIds: [],
  extraIds: [],
  steps: [],
  working: null,
  total: 0,
  status: "idle",
  message: "",
  checks: [],
  checkErrors: [],
  failedCheck: null,
  timings: {},
  engine: "clothsy",
});

let state: AppState = {
  personId: null,
  outfit: emptyOutfit(),
  turn: 0,
  turnMax: 0,
  figureRev: 0,
  compareOriginal: false,
  wardrobe: null,
  lookbookTab: "looks",
  lighting: "daylight",
  pointer: null,
  stop: 0,
  panel: null,
  focusGarment: null,
  compareIds: [],
  stylistOpen: false,
  quota: null,
};

const listeners = new Set<() => void>();
export const getApp = () => state;
export function setApp(p: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const next = typeof p === "function" ? p(state) : p;
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}
export function setOutfit(p: Partial<OutfitState>) {
  setApp((s) => ({ outfit: { ...s.outfit, ...p } }));
}
export function subscribeApp(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export function useApp<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore(subscribeApp, () => sel(state), () => sel(state));
}

export async function refreshQuota() {
  try {
    const r = await fetch("/api/quota", { cache: "no-store" });
    if (r.ok) setApp({ quota: (await r.json()) as Quota });
  } catch {
    /* offline: keep the last known numbers */
  }
}
