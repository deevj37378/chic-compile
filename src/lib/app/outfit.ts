/**
 * Putting outfits on the figure. Used by the buttons and by the stylist's tools,
 * so both do exactly the same real thing.
 */
import { BLOCKED_GARMENT, blockedGarmentName } from "../safety/text";
import { localResetTime } from "../reset";
import { SLOT_OF, today } from "../outfits/rules";
import { all, del, getMeta, listGarments, one, put, setMeta } from "../closet/db";
import type { Garment } from "../closet/types";
import type { DayPlan, Look, Person, TryOnStep } from "../model";
import { hasPhotoConsent } from "../consent";
import { listPeople } from "../people";
import { layerOrder, runOutfit, TryOnError } from "../tryon/client";
import { emptyOutfit, getApp, refreshQuota, setApp, setOutfit, subscribeApp } from "./state";

let ctrl: AbortController | null = null;

export async function currentPerson(): Promise<Person | null> {
  const id = getApp().personId;
  if (!id) return null;
  return (await one<Person>("people", id)) ?? null;
}

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

export interface WearResult {
  ok: boolean;
  message: string;
  firstImageMs?: number;
  totalMs?: number;
  score?: number | null;
  issues?: string[];
  cached?: boolean;
  /** not enough try-ons for the whole outfit: the one piece worth trying on its own */
  suggestOnly?: string;
}

/** Remaining try-ons this visitor may spend; null when unknown. */
export const tryonsLeft = () => getApp().quota?.remaining.tryon ?? null;

/** Why new try-ons can't start here at all (not a daily limit), in plain words; null when they can. */
export function tryonOffMessage(): string | null {
  const off = getApp().quota?.tryonOff;
  if (off === "site") return "Live try-ons are switched off on this site right now. Layers made before still show, and your closet, saved looks, outfit ideas and the stylist all work.";
  if (off === "code") return "Live try-ons need an access code. Enter it in the Atelier panel or under Settings. Layers made before still show, and outfit ideas and the stylist work without one.";
  return null;
}

/**
 * Put these garments on the current person. Resolves when the look is finished and checked.
 * `confirmLast` is asked before spending the visitor's last try-on.
 */
export async function wearOutfit(
  garmentIds: string[],
  opts: { reason?: string; engine?: "clothsy" | "fashn"; confirmLast?: (n: number) => Promise<boolean>; lookId?: string } = {},
): Promise<WearResult> {
  const person = await currentPerson();
  if (!person) return { ok: false, message: "There is no photo of you yet. Add one (or choose the sample model) first." };
  const closet = await listGarments();
  const byId = new Map(closet.map((g) => [g.id, g]));
  const missing = garmentIds.filter((id) => !byId.has(id));
  if (missing.length) return { ok: false, message: "Some of those garments are no longer in the closet." };
  const chosen = garmentIds.map((id) => byId.get(id)!);
  // nobody is ever shown undressed: restricted items never reach a try-on (the server checks the picture too)
  const restricted = chosen.filter((g) => blockedGarmentName(`${g.name} ${g.type}`));
  if (restricted.length) return { ok: false, message: BLOCKED_GARMENT };
  // try-ons use the whole garment: never an icon, a partial crop, or a crop from someone wearing it
  const noPhoto = chosen.filter((g) => (g.needsPhoto || g.fromWorn || g.visibility === "partial") && layerOrder([g]).wear.length);
  if (noPhoto.length) return { ok: false, message: `${noPhoto.map((g) => g.name).join(", ")} ${noPhoto.length === 1 ? "needs" : "need"} a photo of the whole piece on its own (laid flat, hung up or held up) before it can be tried on. Open it in the wardrobe and choose “Replace photo”.` };
  const off = chosen.filter((g) => (g.status ?? "available") !== "available" && !g.wishlist);
  if (off.length) return { ok: false, message: `${off.map((g) => g.name).join(", ")} ${off.length === 1 ? "is" : "are"} marked as not available.` };
  const { wear, extras } = layerOrder(chosen);
  if (!wear.length) return { ok: false, message: "Pick at least one garment to wear. Shoes, bags and jewellery are shown beside you." };

  // how many new try-ons this will spend (cached layers are free)
  const left = tryonsLeft();
  const engine = opts.engine ?? "clothsy";
  const offMsg = tryonOffMessage();
  if (engine === "clothsy" && offMsg && (await newStepsNeeded(person, wear, engine)) > 0) return { ok: false, message: offMsg };
  // what happens to photos changed since this visitor agreed: ask again before sending anything
  if (!(await hasPhotoConsent()) && (await newStepsNeeded(person, wear, engine)) > 0) {
    setApp({ panel: "people" });
    return { ok: false, message: "Where your photo goes has changed. Please read it and agree in the photo panel, then try again." };
  }
  if (engine === "clothsy" && left !== null && !offMsg) {
    const need = await newStepsNeeded(person, wear, engine);
    if (need > 0 && left < need) {
      // never start half an outfit: offer the most important piece, or waiting
      const key = wear.find((g) => SLOT_OF[g.type] === "onePiece") ?? wear.find((g) => SLOT_OF[g.type] === "top") ?? wear.find((g) => SLOT_OF[g.type] === "outer") ?? wear[0];
      const when = localResetTime(nextUtcMidnightClient());
      return {
        ok: false,
        suggestOnly: left > 0 ? key.id : undefined,
        message:
          left > 0
            ? `This outfit needs ${need} new try-ons and only ${left} ${left === 1 ? "is" : "are"} left today, so it was not started. You could try just the ${key.name} now, or wait until ${when} when try-ons reset. Saved looks and outfit ideas are free meanwhile.`
            : `No try-ons are left today. They reset at ${when}. Saved looks and outfit ideas are free meanwhile.`,
      };
    }
    if (need > 0 && left - need <= 0 && opts.confirmLast && !(await opts.confirmLast(need))) return { ok: false, message: "Cancelled: kept your last try-ons." };
  }

  ctrl?.abort();
  ctrl = new AbortController();
  const signal = ctrl.signal;
  setApp({ turn: 0 });
  setOutfit({ ...emptyOutfit(), garmentIds: wear.map((g) => g.id), extraIds: extras.map((g) => g.id), total: wear.length, status: "running", working: 0, message: `Putting on ${wear[0].name}…`, engine, reason: opts.reason, lookId: opts.lookId });
  let anyNew = false;
  try {
    const r = await runOutfit({
      engine,
      person,
      garments: wear,
      signal,
      onBadLayer: (index, garment, check) =>
        new Promise((resolve) => {
          const l = tryonsLeft();
          setOutfit({ badLayer: { index, name: garment.name, issues: check.issues, canRetry: l === null || l > 0 }, message: `Layer ${index + 1} is not right. Nothing more is made until you choose.` });
          badLayerChoice = (c) => {
            badLayerChoice = null;
            setOutfit({ badLayer: null });
            resolve(c);
          };
        }),
      onEvent: (e) => {
        const o = getApp().outfit;
        if (e.type === "step-start") setOutfit({ working: e.index, layerStartedAt: Date.now(), message: `Layer ${e.index + 1} of ${e.total}: putting on ${e.garment.name}…` });
        if (e.type === "step-image") {
          anyNew ||= !e.cached;
          const steps = [...o.steps];
          steps[e.index] = e.step;
          steps.length = e.index + 1;
          setOutfit({ steps, timings: { ...o.timings, firstImageMs: o.timings.firstImageMs ?? (e.cached ? undefined : e.elapsedMs) }, message: e.cached ? `Layer ${e.index + 1} reused from earlier (no try-on spent).` : `Layer ${e.index + 1} ready · checking it…` });
        }
        if (e.type === "step-check") {
          const checks = [...o.checks];
          checks[e.index] = e.check;
          setOutfit({ checks });
        }
        if (e.type === "check-error") setOutfit({ checkErrors: [...o.checkErrors, e.message] });
        if (e.type === "retry") setOutfit({ message: `Trying layer ${e.index + 1} again…` });
      },
    });
    const final = r.checks.filter(Boolean) as NonNullable<(typeof r.checks)[number]>[];
    const score = final.length ? Math.round(final.reduce((s, c) => s + c.score, 0) / final.length) : null;
    setOutfit({
      steps: r.steps,
      checks: r.checks,
      failedCheck: r.failedCheck,
      accepted: r.accepted,
      timings: { ...getApp().outfit.timings, totalMs: r.timings.totalMs, firstImageMs: getApp().outfit.timings.firstImageMs, cached: !anyNew },
      status: "done",
      working: null,
      message: r.failedCheck ? `Stopped at layer ${r.failedCheck.index + 1}: the last good layer is shown.` : "Ready.",
    });
    if (anyNew) refreshQuota();
    return {
      ok: true,
      message: r.failedCheck ? `Done with a problem: ${r.failedCheck.issues.join(" ")}` : "The outfit is on.",
      firstImageMs: getApp().outfit.timings.firstImageMs,
      totalMs: r.timings.totalMs,
      score,
      issues: final.flatMap((c) => c.issues),
      cached: !anyNew,
    };
  } catch (e) {
    if ((e as Error).name === "AbortError") {
      setOutfit({ status: "cancelled", working: null, message: "Stopped." });
      return { ok: false, message: "Stopped before it finished." };
    }
    const err = e instanceof TryOnError ? e : new TryOnError(e instanceof Error ? e.message : "The try-on failed.", "UNKNOWN", true);
    setOutfit({ status: "error", working: null, message: err.message, error: { message: err.message, code: err.code, retry: err.retry } });
    if (anyNew) refreshQuota();
    return { ok: false, message: err.message };
  }
}

const nextUtcMidnightClient = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
};

/** The visitor's answer when a layer is wrong (Atelier card or stylist). */
let badLayerChoice: ((c: "retry" | "continue" | "stop") => void) | null = null;
export function decideBadLayer(c: "retry" | "continue" | "stop") {
  badLayerChoice?.(c);
}

export function cancelOutfit() {
  badLayerChoice?.("stop");
  ctrl?.abort();
}

async function newStepsNeeded(person: Person, wear: Garment[], engine: string) {
  const { stepKey, garmentHash } = await import("../tryon/client");
  let base = person.hash;
  let need = 0;
  for (const g of wear) {
    const key = await stepKey(engine as "clothsy", base, await garmentHash(g));
    const hit = await one<TryOnStep>("tryons", key);
    if (!hit) need++;
    base = key;
  }
  return need;
}

/** Show the person without any try-on. */
export function clearOutfit() {
  ctrl?.abort();
  setOutfit(emptyOutfit());
  setMeta("outfitOnScreen", null).catch(() => {});
}

/* --------------------------------- looks ----------------------------------- */

export async function saveLook(name?: string): Promise<Look | null> {
  const o = getApp().outfit;
  const pid = getApp().personId;
  if (!pid || !o.steps.length || o.status === "running") return null;
  const closet = await listGarments();
  const names = o.garmentIds.map((id) => closet.find((g) => g.id === id)?.name).filter(Boolean);
  const look: Look = {
    id: o.lookId ?? uid(),
    name: name?.trim() || names.join(" + ").slice(0, 80) || "Look",
    personId: pid,
    garmentIds: o.garmentIds,
    extraIds: o.extraIds,
    stepKeys: o.steps.map((s) => s.key),
    favourite: false,
    reason: o.reason,
    createdAt: Date.now(),
  };
  // the same picture, or the same pieces on the same person, updates that look instead of hanging a copy
  const pieces = (l: Pick<Look, "garmentIds" | "extraIds">) => [...l.garmentIds, ...l.extraIds].sort().join();
  const same = (await all<Look>("looks")).find((l) => l.personId === pid && (l.stepKeys.join() === look.stepKeys.join() || pieces(l) === pieces(look)));
  if (same) look.id = same.id;
  const prev = same ?? (o.lookId ? await one<Look>("looks", o.lookId) : undefined);
  if (prev) Object.assign(look, { favourite: prev.favourite, createdAt: prev.createdAt, name: name?.trim() || prev.name, turnKey: prev.turnKey });
  await put("looks", look);
  setOutfit({ lookId: look.id });
  return look;
}

export const listLooks = async () => (await all<Look>("looks")).sort((a, b) => b.createdAt - a.createdAt);
export const deleteLook = (id: string) => del("looks", id);

/** Put a saved look back on (its layers are cached, so this costs nothing). */
export async function wearLook(look: Look) {
  if (look.personId !== getApp().personId) {
    const people = await listPeople();
    if (people.some((p) => p.id === look.personId)) setApp({ personId: look.personId });
  }
  return wearOutfit([...look.garmentIds, ...look.extraIds], { lookId: look.id, reason: look.reason });
}

/* --------------------------------- planner --------------------------------- */

export const getPlan = (date: string) => one<DayPlan>("plans", date);
export const listPlans = async () => (await all<DayPlan>("plans")).sort((a, b) => a.date.localeCompare(b.date));
export async function planDay(date: string, p: Partial<DayPlan>) {
  const cur = (await one<DayPlan>("plans", date)) ?? { date };
  await put("plans", { ...cur, ...p, date });
}
export const unplanDay = (date: string) => del("plans", date);

/** Record that these garments were worn on a date (defaults to today). */
export async function markWorn(garmentIds: string[], date = today()) {
  const closet = await listGarments();
  for (const id of garmentIds) {
    const g = closet.find((x) => x.id === id);
    if (!g) continue;
    const wears = Array.from(new Set([...(g.wears ?? []), date])).sort();
    await put("garments", { ...g, wears });
  }
  const plan = await one<DayPlan>("plans", date);
  if (plan) await put("plans", { ...plan, worn: true });
}

/* ---------------------- the look on screen survives a reload ---------------------- */

interface SavedOutfit {
  personId: string;
  garmentIds: string[];
  extraIds: string[];
  stepKeys: string[];
  engine: "clothsy" | "fashn";
  timings: OutfitTimings;
  reason?: string;
  lookId?: string;
}
type OutfitTimings = ReturnType<typeof getApp>["outfit"]["timings"];

let saving = false;
export function keepOutfitAcrossReloads() {
  let last = "";
  return subscribeApp(() => {
    const { outfit: o, personId } = getApp();
    if (o.status !== "done" || !personId || !o.steps.length) return;
    const data: SavedOutfit = { personId, garmentIds: o.garmentIds, extraIds: o.extraIds, stepKeys: o.steps.map((s) => s.key), engine: o.engine, timings: o.timings, reason: o.reason, lookId: o.lookId };
    const sig = JSON.stringify(data);
    if (sig === last || saving) return;
    last = sig;
    setMeta("outfitOnScreen", data).catch(() => {});
  });
}

export async function restoreOutfit() {
  const saved = await getMeta<SavedOutfit | null>("outfitOnScreen").catch(() => null);
  if (!saved || saved.personId !== getApp().personId) return;
  const steps = (await Promise.all(saved.stepKeys.map((k) => one<TryOnStep>("tryons", k)))).filter(Boolean) as TryOnStep[];
  if (steps.length !== saved.stepKeys.length) return;
  saving = true;
  setOutfit({
    ...emptyOutfit(),
    garmentIds: saved.garmentIds,
    extraIds: saved.extraIds,
    steps,
    total: steps.length,
    status: "done",
    message: "",
    checks: steps.map((s) => s.check ?? null),
    timings: saved.timings,
    engine: saved.engine,
    reason: saved.reason,
    lookId: saved.lookId,
  });
  saving = false;
}
