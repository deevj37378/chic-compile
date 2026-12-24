/**
 * The stylist's tools. Each one does the real thing in the app and returns what
 * actually happened, so the model can never claim an action that did not occur.
 * Shared by the text stylist (agent loop) and the live voice session.
 */
import { isAccessory } from "../closet/types";
import type { Product } from "../shops/types";
import { all, getMeta, listGarments, put, setMeta, del, updateGarment } from "../closet/db";
import { TYPE_LABEL, AVAILABILITY, AVAILABILITY_LABEL, type Garment } from "../closet/types";
import type { DayPlan, Look, Memory, Settings } from "../model";
import { LIGHTING_LABEL, type Lighting } from "../model";
import { today as localToday, combinations, gaps, neglectedFirst, outfitKey, packTrip, planWeek, SLOT_OF, wearStats, type Need, type Outfit } from "../outfits/rules";
import { getApp, setApp } from "../app/state";
import { clearOutfit, listLooks, markWorn, planDay, saveLook, wearLook, wearOutfit } from "../app/outfit";
import { describe, findPlace, forecast, type DayWeather, type Place } from "../weather";

import { DECLARATIONS, type Json } from "./decls";
import { checkText, SAFE_REPLY } from "../safety/text";
export { DECLARATIONS };
export type { Json };

export interface ToolContext {
  /** ask the visitor yes/no (spending the last try-on, deleting) */
  confirm: (question: string) => Promise<boolean>;
  /** show outfit option cards in the conversation */
  showOptions: (opts: OptionCard[]) => void;
  /** show real shop products as cards */
  showProducts?: (products: Product[], message?: string) => void;
  /** a short line of progress, like "Checking Friday's weather" */
  progress: (text: string) => void;
  signal?: AbortSignal;
}

export interface OptionCard {
  title: string;
  reason: string;
  garmentIds: string[];
  label?: string;
}

/* --------------------------------- helpers --------------------------------- */

/** Exact counts by type ("Shirt": 4), with unavailable pieces counted separately. */
export function closetCounts(items: Garment[]) {
  const out: Record<string, number> = {};
  for (const g of items) {
    const k = TYPE_LABEL[g.type] + ((g.status ?? "available") === "available" ? "" : ` (${AVAILABILITY_LABEL[g.status!].toLowerCase()})`);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

const ROOMS: Record<string, number> = { closet: 2, atelier: 3, lookbook: 4 };
const today = () => localToday();

function brief(g: Garment) {
  const w = wearStats(g);
  return {
    id: g.id,
    name: g.name,
    type: TYPE_LABEL[g.type],
    colour: g.colour,
    pattern: g.pattern,
    fabric: g.fabric || undefined,
    formality: g.formality,
    season: g.season,
    warmth: g.warmth,
    status: AVAILABILITY_LABEL[g.status ?? "available"],
    wears: w.wears,
    last_worn: w.lastWorn ?? "not recorded",
    ...(g.wishlist ? { not_owned: "try-before-you-buy item" } : {}),
  };
}

async function settings(): Promise<Settings> {
  return (await getMeta<Settings>("settings")) ?? {};
}

async function place(city?: string): Promise<Place | null> {
  if (city) {
    const found = await findPlace(city);
    if (!found.length) throw new Error(`No place called “${city}” was found. Check the spelling or add the country.`);
    return found[0];
  }
  const s = await settings();
  return s.city ?? null;
}

async function weatherFor(city: string | undefined, date: string | undefined): Promise<{ place: Place; day: DayWeather } | { error: string }> {
  try {
    const p = await place(city);
    if (!p) return { error: "No city is saved. Ask the visitor which city, then call set_city." };
    const d = date || today();
    const days = await forecast(p);
    const day = days.find((x) => x.date === d);
    if (!day) return { error: `No forecast for ${d}: forecasts reach ${days.at(-1)?.date ?? "16 days ahead"}.` };
    return { place: p, day };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Weather unavailable." };
  }
}

async function memory(): Promise<Memory[]> {
  return (await all<Memory>("memory")).sort((a, b) => a.createdAt - b.createdAt);
}

async function rejectedKeys(): Promise<string[]> {
  return (await getMeta<string[]>("rejected")) ?? [];
}

const fmtOutfit = (o: Outfit, byId: Map<string, Garment>) => ({
  garment_ids: o.garmentIds,
  pieces: o.garmentIds.map((id) => byId.get(id)?.name ?? id),
  shoes: o.shoesId ? { id: o.shoesId, name: byId.get(o.shoesId)?.name } : undefined,
  score: o.score,
  notes: o.notes.length ? o.notes : undefined,
});

/* ------------------------------ implementations ----------------------------- */

export async function runTool(name: string, args: Json, ctx: ToolContext): Promise<Json> {
  // no tool runs for a request the safety rule forbids, whoever asks (text, voice or model)
  if (checkText(JSON.stringify(args ?? {})).blocked) return { ok: false, error: "refused", say: SAFE_REPLY };
  const a = args as Record<string, never>;
  switch (name) {
    case "get_scene": {
      const s = getApp();
      const closet = await listGarments();
      const byId = new Map(closet.map((g) => [g.id, g]));
      const st = await settings();
      return {
        room: ["home", "plan", "closet", "atelier", "lookbook"][s.stop],
        person: s.personId ? "chosen" : "none yet",
        outfit_on_figure: s.outfit.garmentIds.map((id) => byId.get(id)?.name ?? id),
        outfit_ids: s.outfit.garmentIds,
        outfit_status: s.outfit.status,
        accuracy_check: s.outfit.checks.filter(Boolean).map((c) => ({ score: c!.score, issues: c!.issues })),
        turn_degrees: Math.round(s.turn),
        max_turn_degrees: s.turnMax,
        lighting: LIGHTING_LABEL[s.lighting],
        tryons_left_today: s.quota?.remaining.tryon ?? "unknown",
        closet_size: closet.filter((g) => !g.wishlist).length,
        // exact counts, so the stylist never estimates
        closet_by_type: closetCounts(closet.filter((g) => !g.wishlist)),
        not_owned_trying: closet.filter((g) => g.wishlist).length,
        city: st.city?.name ?? "not set",
        dress_style: st.dressStyle ?? "not asked yet",
      };
    }
    case "go_to_room": {
      const i = ROOMS[String(a.room)];
      if (i === undefined) return { ok: false, error: "Unknown room." };
      window.dispatchEvent(new CustomEvent("app:goto", { detail: i }));
      return { ok: true, room: a.room };
    }
    case "search_shops": {
      ctx.progress(`Looking in the shops for ${String(a.query ?? a.type ?? "that")}`);
      const { searchShops } = await import("../shops/client");
      const r = await searchShops({ q: String(a.query ?? ""), type: a.type ? String(a.type) : undefined, colour: a.colour ? String(a.colour) : undefined, formality: a.formality ? String(a.formality) : undefined, gender: a.gender === "men" || a.gender === "women" ? a.gender : undefined, size: a.size ? String(a.size) : undefined, maxPrice: Number(a.max_price) > 0 ? Number(a.max_price) : undefined });
      if (r.refused) return { ok: false, error: "refused", say: SAFE_REPLY };
      if (r.error) return { ok: false, error: r.error };
      if (!r.products.length) return { ok: true, products: [], note: "Nothing suitable was found in the listed shops. Say so plainly, and offer the other route: paste a product link or a screenshot (Closet → Thinking of buying). Never invent a product." };
      ctx.showProducts?.(r.products, r.message);
      return {
        ok: true,
        shown: r.products.length,
        match: r.kind ?? "exact",
        ...(r.message ? { say_first: r.message } : {}),
        products: r.products.map((p) => ({ product_id: p.id, title: p.title, shop: p.shop, price: `₹${p.price}`, pieces: p.pieces, type: p.type, ...(p.note ? { note: p.note } : {}) })),
        note: "Cards are shown with photo, price, shop and stock. If say_first is given, tell the visitor that plainly (never call a blazer and trousers a suit). The first is the best match: if the visitor says 'try that on', use try_product with it.",
      };
    }
    case "try_product": {
      const { lastProducts, seeItOnMe } = await import("../shops/client");
      const p = lastProducts.find((x) => x.id === a.product_id) ?? (a.product_id ? undefined : lastProducts[0]);
      if (!p) return { ok: false, error: "That product is not in the last list shown. Search again first." };
      return { ...(await seeItOnMe(p, ctx.confirm)) } as Json;
    }
    case "open_wardrobe": {
      const which = a.which === "accessories" ? "accessories" : "clothes";
      if (getApp().stop !== 2) window.dispatchEvent(new CustomEvent("app:goto", { detail: 2 }));
      const { openWardrobe } = await import("@/components/Wardrobe");
      window.setTimeout(() => openWardrobe(which), getApp().stop !== 2 ? 1200 : 0);
      return { ok: true, opened: which === "accessories" ? "the accessories cupboard" : "the wardrobe" };
    }
    case "turn_figure": {
      const want = Math.max(-180, Math.min(180, Number(a.degrees) || 0));
      const max = getApp().turnMax;
      if (max === 0 && getApp().quota?.hf.enabled === false) return { ok: false, error: "Turning is switched off on this site right now; only the front view is available. Say so plainly." };
      const got = Math.max(-max, Math.min(max, want));
      if (getApp().stop !== 3) window.dispatchEvent(new CustomEvent("app:goto", { detail: 3 }));
      setApp({ turn: got });
      return { ok: true, degrees: got, ...(got !== want ? { note: `The figure can only turn ±${max}° with the views available, so it stopped at ${got}°.` } : {}) };
    }
    case "focus_on": {
      setApp({ pointer: { part: String(a.part), label: String(a.note ?? a.part).slice(0, 60), at: Date.now() } });
      return { ok: true };
    }
    case "set_lighting": {
      const m = String(a.mode) as Lighting;
      if (!(m in LIGHTING_LABEL)) return { ok: false, error: "Unknown lighting." };
      setApp({ lighting: m });
      return { ok: true, lighting: LIGHTING_LABEL[m] };
    }
    case "find_garments": {
      ctx.progress("Looking through your closet");
      const q = String(a.query ?? "").toLowerCase();
      const list = (await listGarments()).filter((g) => {
        if (!a.include_unavailable && (g.status ?? "available") !== "available") return false;
        if (a.type && g.type !== a.type && TYPE_LABEL[g.type].toLowerCase() !== String(a.type).toLowerCase() && SLOT_OF[g.type] !== a.type) return false;
        if (a.formality && g.formality !== a.formality) return false;
        if (q && !`${g.name} ${g.colour} ${g.pattern} ${g.fabric} ${g.type} ${g.brand ?? ""}`.toLowerCase().includes(q)) return false;
        return true;
      });
      return { count: list.length, garments: list.slice(0, 40).map(brief) };
    }
    case "get_weather": {
      ctx.progress(`Checking the weather${a.date ? ` for ${a.date}` : ""}`);
      const w = await weatherFor(a.city, a.date);
      if ("error" in w) return { ok: false, error: w.error };
      return { ok: true, place: [w.place.name, w.place.country].filter(Boolean).join(", "), date: w.day.date, forecast: describe(w.day), max_c: w.day.max, min_c: w.day.min, rain_chance: w.day.rain, wind_kmh: w.day.wind };
    }
    case "plan_outfits": {
      ctx.progress("Putting outfits together from your closet");
      const closet = await listGarments();
      const owned = closet.filter((g) => !g.wishlist || (a.must_include as string[] | undefined)?.includes(g.id));
      if (!owned.length) return { ok: false, error: "The closet is empty. The visitor needs to add clothes first (Closet room → Add clothes)." };
      const need: Need = { formality: a.formality || undefined, mustInclude: a.must_include, exclude: a.exclude, rejected: await rejectedKeys() };
      let weather: Json | undefined;
      if (a.date || a.city) {
        const w = await weatherFor(a.city, a.date);
        if ("error" in w) weather = { unavailable: w.error };
        else {
          need.weather = w.day;
          weather = { place: w.place.name, date: w.day.date, forecast: describe(w.day) };
        }
      }
      const list = combinations(owned, need);
      const byId = new Map(closet.map((g) => [g.id, g]));
      const unavailable = closet.filter((g) => (g.status ?? "available") !== "available").map((g) => `${g.name} (${AVAILABILITY_LABEL[g.status!]})`);
      if (!list.length) {
        const all2 = combinations(owned, { ...need, weather: undefined, formality: undefined });
        return { ok: false, weather, unavailable_pieces: unavailable, error: all2.length ? "No combination of the available clothes suits this occasion and weather. Say why plainly and suggest the closest option or what is missing." : "The available clothes cannot make a full outfit (they need a top and a bottom, or a one-piece)." };
      }
      // accessories from their own cupboard that suit the occasion (shown beside the figure)
      const rank = { casual: 0, "smart-casual": 1, formal: 2, festive: 2 } as const;
      const want = a.formality ? rank[a.formality as keyof typeof rank] ?? 1 : null;
      const accessories = owned
        .filter((g) => isAccessory(g.type) && (g.status ?? "available") === "available" && !g.needsPhoto)
        .filter((g) => want === null || Math.abs(rank[g.formality] - want) <= 1)
        .slice(0, 8)
        .map((g) => ({ id: g.id, name: g.name, type: g.type, colour: g.colour, formality: g.formality }));
      return { ok: true, weather, unavailable_pieces: unavailable.length ? unavailable : undefined, candidates: list.slice(0, 12).map((o) => fmtOutfit(o, byId)), total_valid: list.length, accessories: accessories.length ? accessories : undefined };
    }
    case "show_outfit_options": {
      const closet = new Map((await listGarments()).map((g) => [g.id, g]));
      const opts = ((a.options as unknown as { title: string; reason: string; garment_ids: string[] }[]) ?? []).slice(0, 3);
      const bad = opts.flatMap((o) => o.garment_ids.filter((id) => !closet.has(id)));
      if (bad.length) return { ok: false, error: `Unknown garment ids: ${bad.join(", ")}. Only use ids from the closet.` };
      ctx.showOptions(opts.map((o) => ({ title: String(o.title).slice(0, 40), reason: String(o.reason).slice(0, 220), garmentIds: o.garment_ids })));
      return { ok: true, shown: opts.length };
    }
    case "try_on": {
      const ids = (a.garment_ids as unknown as string[]) ?? [];
      const closet = new Map((await listGarments()).map((g) => [g.id, g]));
      ctx.progress(`Trying on ${ids.map((id) => closet.get(id)?.name).filter(Boolean).join(", ")}`);
      if (getApp().stop !== 3) window.dispatchEvent(new CustomEvent("app:goto", { detail: 3 }));
      const r = await wearOutfit(ids, { reason: a.reason, confirmLast: (n) => ctx.confirm(`This uses your last ${n === 1 ? "try-on" : `${n} try-ons`} for today. Go ahead?`) });
      return { ...r, note: r.ok ? "The result is a visualisation, not proof of fit. Look at the check score and issues before praising it." : undefined };
    }
    case "swap_garment": {
      const cur = getApp().outfit.garmentIds.concat(getApp().outfit.extraIds);
      const closet = new Map((await listGarments()).map((g) => [g.id, g]));
      const add = closet.get(String(a.add_id));
      if (!add) return { ok: false, error: "That garment is not in the closet." };
      let next = cur.filter((id) => id !== a.remove_id);
      // replace whatever sits in the same slot
      if (!a.remove_id) next = next.filter((id) => SLOT_OF[closet.get(id)?.type ?? "other"] !== SLOT_OF[add.type] || SLOT_OF[add.type] === "extra");
      if (SLOT_OF[add.type] === "onePiece") next = next.filter((id) => !["top", "bottom", "onePiece"].includes(SLOT_OF[closet.get(id)?.type ?? "other"]));
      if (SLOT_OF[add.type] === "top" || SLOT_OF[add.type] === "bottom") next = next.filter((id) => SLOT_OF[closet.get(id)?.type ?? "other"] !== "onePiece");
      next.push(add.id);
      ctx.progress(`Swapping in ${add.name}`);
      const r = await wearOutfit(next, { confirmLast: (n) => ctx.confirm(`This uses your last ${n === 1 ? "try-on" : `${n} try-ons`} for today. Go ahead?`) });
      return { ...r, outfit: next.map((id) => closet.get(id)?.name) };
    }
    case "design_versions": {
      ctx.progress("The designer is reworking the outfit");
      const closet = await listGarments();
      const byId = new Map(closet.map((g) => [g.id, g]));
      const base = ((a.garment_ids as unknown as string[]) ?? getApp().outfit.garmentIds).filter((id) => byId.has(id));
      if (!base.length) return { ok: false, error: "There is no outfit to start from. Try one on first or pass garment ids." };
      return { ok: true, ...designVersions(base, closet) };
    }
    case "rescue_garment": {
      const closet = await listGarments();
      const target = a.garment_id ? closet.find((g) => g.id === a.garment_id) : neglectedFirst(closet.filter((g) => (g.status ?? "available") === "available"))[0];
      if (!target) return { ok: false, error: "No garment to rescue: the closet needs clothes first." };
      ctx.progress(`Building outfits around ${target.name}`);
      const byId = new Map(closet.map((g) => [g.id, g]));
      const list = combinations(closet, { mustInclude: [target.id], rejected: await rejectedKeys() });
      const picks = diverse(list, 3);
      return { ok: true, garment: brief(target), outfits: picks.map((o) => fmtOutfit(o, byId)), note: picks.length < 3 ? `Only ${picks.length} valid outfit${picks.length === 1 ? "" : "s"} include it.` : undefined };
    }
    case "compare_looks": {
      const looks = await listLooks();
      const ids = ((a.look_ids as unknown as string[]) ?? []).filter((id) => looks.some((l) => l.id === id));
      const pick = (ids.length ? ids : looks.slice(0, 3).map((l) => l.id)).slice(0, 3);
      if (pick.length < 2) return { ok: false, error: "Fewer than two saved looks to compare." };
      setApp({ compareIds: pick, panel: "compare" });
      return { ok: true, comparing: pick.map((id) => looks.find((l) => l.id === id)!.name) };
    }
    case "list_looks": {
      const looks = await listLooks();
      const byId = new Map((await listGarments()).map((g) => [g.id, g]));
      return { looks: looks.slice(0, 20).map((l) => ({ id: l.id, name: l.name, favourite: l.favourite, pieces: [...l.garmentIds, ...l.extraIds].map((id) => byId.get(id)?.name ?? "(deleted)") })) };
    }
    case "wear_look": {
      const look = (await listLooks()).find((l) => l.id === a.look_id);
      if (!look) return { ok: false, error: "No saved look with that id." };
      if (getApp().stop !== 3) window.dispatchEvent(new CustomEvent("app:goto", { detail: 3 }));
      return { ...(await wearLook(look)) };
    }
    case "save_look": {
      const look = await saveLook(a.name);
      return look ? { ok: true, look_id: look.id, name: look.name } : { ok: false, error: "There is no finished outfit on the figure to save." };
    }
    case "plan_day": {
      const date = String(a.date ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "Use a date like 2027-01-08." };
      const closet = new Map((await listGarments()).map((g) => [g.id, g]));
      const ids = (a.garment_ids as unknown as string[] | undefined)?.filter((id) => closet.has(id));
      const looks = await listLooks();
      if (a.look_id && !looks.some((l) => l.id === a.look_id)) return { ok: false, error: "No saved look with that id." };
      const p: Partial<DayPlan> = { lookId: a.look_id || undefined, garmentIds: ids?.length ? ids : undefined, note: a.note ? String(a.note).slice(0, 80) : undefined };
      if (!p.lookId && !p.garmentIds) {
        const o = getApp().outfit;
        if (o.garmentIds.length) {
          const look = await saveLook();
          p.lookId = look?.id;
          p.garmentIds = look ? undefined : o.garmentIds;
        }
      }
      if (!p.lookId && !p.garmentIds) return { ok: false, error: "Nothing to plan: give a look or garments." };
      await planDay(date, p);
      return { ok: true, date };
    }
    case "set_availability": {
      const status = String(a.status);
      if (!AVAILABILITY.includes(status as (typeof AVAILABILITY)[number])) return { ok: false, error: "Unknown status." };
      const closet = await listGarments();
      const ids = ((a.garment_ids as string[]) ?? []).filter((id) => closet.some((g) => g.id === id));
      if (!ids.length) return { ok: false, error: "None of those garments are in the closet. Use find_garments for their ids." };
      for (const id of ids) await updateGarment(id, { status: status as (typeof AVAILABILITY)[number] });
      return { ok: true, updated: ids.map((id) => closet.find((g) => g.id === id)!.name), status };
    }
    case "plan_week": {
      const start = String(a.start_date ?? today());
      const days = Math.max(1, Math.min(7, Number(a.days) || 5));
      ctx.progress(`Planning ${days} days`);
      const closet = (await listGarments()).filter((g) => !g.wishlist);
      const p = await place(a.city).catch(() => null);
      const fc = p ? await forecast(p).catch(() => []) : [];
      const dates = Array.from({ length: days }, (_, i) => new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10));
      const rej = await rejectedKeys();
      const plan = planWeek(closet, dates.map((date) => ({ date, need: { formality: a.formality || undefined, weather: fc.find((d) => d.date === date), rejected: rej } })));
      const byId = new Map(closet.map((g) => [g.id, g]));
      if (a.save) for (const d of plan) if (d.outfit) await planDay(d.date, { garmentIds: [...d.outfit.garmentIds, ...(d.outfit.shoesId ? [d.outfit.shoesId] : [])] });
      const repeats = plan.flatMap((d) => d.outfit?.garmentIds ?? []).filter((id, i, arr) => arr.indexOf(id) !== i);
      return {
        ok: true,
        saved: !!a.save,
        weather: p ? (fc.length ? "included" : "unavailable") : "no city saved",
        days: plan.map((d) => ({ date: d.date, weather: fc.find((x) => x.date === d.date) ? describe(fc.find((x) => x.date === d.date)!) : undefined, outfit: d.outfit ? fmtOutfit(d.outfit, byId) : null, problem: d.reason })),
        repeated_pieces: [...new Set(repeats)].map((id) => byId.get(id)?.name),
      };
    }
    case "pack_trip": {
      const days = Math.max(1, Math.min(14, Number(a.days) || 3));
      ctx.progress(`Packing for ${a.city}`);
      const p = await place(a.city).catch((e) => e as Error);
      if (p instanceof Error || !p) return { ok: false, error: p instanceof Error ? p.message : "Unknown city." };
      const fc = await forecast(p).catch(() => []);
      const start = String(a.start_date ?? today());
      const dates = Array.from({ length: days }, (_, i) => new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10));
      const closet = (await listGarments()).filter((g) => !g.wishlist);
      const r = packTrip(closet, dates.map((date) => ({ date, need: { formality: a.formality || undefined, weather: fc.find((d) => d.date === date) } })));
      const byId = new Map(closet.map((g) => [g.id, g]));
      return {
        ok: true,
        place: [p.name, p.country].filter(Boolean).join(", "),
        forecast_days: fc.filter((d) => dates.includes(d.date)).map((d) => ({ date: d.date, forecast: describe(d) })),
        pack: r.packed.map((id) => byId.get(id)?.name),
        pieces: r.packed.length,
        days: r.plan.map((d) => ({ date: d.date, outfit: d.outfit ? d.outfit.garmentIds.map((id) => byId.get(id)?.name) : "no suitable outfit" })),
      };
    }
    case "mark_worn": {
      const ids = ((a.garment_ids as unknown as string[]) ?? getApp().outfit.garmentIds.concat(getApp().outfit.extraIds)).slice(0, 10);
      if (!ids.length) return { ok: false, error: "No garments given and nothing on the figure." };
      const date = a.date && /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : today();
      await markWorn(ids, date);
      return { ok: true, date, count: ids.length };
    }
    case "what_to_buy": {
      ctx.progress("Testing possible purchases against your closet");
      const closet = (await listGarments()).filter((g) => !g.wishlist);
      if (closet.length < 2) return { ok: false, error: "Add a few garments first; gaps are measured against what you own." };
      const list = gaps(closet).slice(0, 5);
      return {
        ok: true,
        suggestions: list.map((c) => ({
          description: `${c.colour} ${TYPE_LABEL[c.type].toLowerCase()} (${c.formality})`,
          ...(c.kind === "completes" ? { outfits_it_finishes: c.unlocks } : { new_outfits: c.unlocks }),
          search_query: `${c.colour} ${c.formality === "formal" ? "formal " : ""}${TYPE_LABEL[c.type].toLowerCase()}`,
        })),
        note: "Counts are computed by the same outfit rules the stylist uses. Each idea is a different kind of garment. To show real products, call search_shops with an idea's search_query. Never invent a product, price or shop.",
      };
    }
    case "remember_preference": {
      const m: Memory = { id: crypto.randomUUID(), text: String(a.text).slice(0, 160), kind: (["like", "dislike", "rule", "fact"].includes(String(a.kind)) ? a.kind : "fact") as Memory["kind"], source: "stylist", createdAt: Date.now() };
      await put("memory", m);
      return { ok: true, remembered: m.text };
    }
    case "reject_outfit": {
      const ids = (a.garment_ids as unknown as string[]) ?? [];
      if (!ids.length) return { ok: false, error: "No garments given." };
      const list = await rejectedKeys();
      await setMeta("rejected", Array.from(new Set([...list, outfitKey(ids)])));
      if (a.reason) await put("memory", { id: crypto.randomUUID(), text: `Rejected an outfit: ${String(a.reason).slice(0, 120)}`, kind: "dislike", source: "stylist", createdAt: Date.now() } satisfies Memory);
      return { ok: true };
    }
    case "set_city": {
      const found = await findPlace(String(a.city ?? "")).catch(() => []);
      if (!found.length) return { ok: false, error: `No place called “${a.city}” was found. Ask the visitor to check the spelling or add the country.` };
      const s = await settings();
      await setMeta("settings", { ...s, city: found[0] } satisfies Settings);
      return { ok: true, city: [found[0].name, found[0].admin, found[0].country].filter(Boolean).join(", ") };
    }
    case "set_dress_style": {
      const s = await settings();
      await setMeta("settings", { ...s, dressStyle: String(a.style).slice(0, 80) } satisfies Settings);
      return { ok: true };
    }
    default:
      return { ok: false, error: `Unknown tool ${name}.` };
  }
}

/** Pick `n` outfits that differ from each other, best first. */
export function diverse(list: Outfit[], n: number): Outfit[] {
  const out: Outfit[] = [];
  for (const o of list) {
    if (out.length >= n) break;
    if (out.some((p) => p.garmentIds.filter((id) => o.garmentIds.includes(id)).length > o.garmentIds.length / 2)) continue;
    out.push(o);
  }
  for (const o of list) {
    if (out.length >= n) break;
    if (!out.includes(o)) out.push(o);
  }
  return out;
}

/**
 * Safe, elevated and bold versions of an outfit, in code. The designer (the model)
 * explains the changes; it does not invent pieces.
 */
export function designVersions(baseIds: string[], closet: Garment[]) {
  const byId = new Map(closet.map((g) => [g.id, g]));
  const base = baseIds.map((id) => byId.get(id)!).filter(Boolean);
  const avail = closet.filter((g) => !g.wishlist && (g.status ?? "available") === "available");
  const rank = { casual: 0, "smart-casual": 1, formal: 2, festive: 3 } as const;
  const sat = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return mx ? (mx - mn) / mx : 0;
  };
  const swapIn = (score: (g: Garment) => number, label: string) => {
    let best: { ids: string[]; change: string; gain: number } | null = null;
    for (const cur of base) {
      const slot = SLOT_OF[cur.type];
      for (const alt of avail) {
        if (alt.id === cur.id || SLOT_OF[alt.type] !== slot) continue;
        const gain = score(alt) - score(cur);
        if (gain <= 0) continue;
        if (!best || gain > best.gain) best = { ids: base.map((g) => (g.id === cur.id ? alt.id : g.id)), change: `${label}: ${cur.name} → ${alt.name}`, gain };
      }
    }
    return best;
  };
  const outer = avail.filter((g) => SLOT_OF[g.type] === "outer" && !baseIds.includes(g.id));
  const hasOuter = base.some((g) => SLOT_OF[g.type] === "outer");
  const elevated =
    swapIn((g) => rank[g.formality] * 2 + (g.pattern && /plain|solid/i.test(g.pattern) ? 0.5 : 0), "a sharper piece") ??
    (!hasOuter && outer.length ? { ids: [...baseIds, outer.sort((x, y) => rank[y.formality] - rank[x.formality])[0].id], change: `adds a layer: ${outer[0].name}`, gain: 1 } : null);
  const accessories = avail.filter((g) => isAccessory(g.type) && !g.needsPhoto && !baseIds.includes(g.id));
  const topRank = Math.max(...base.map((g) => rank[g.formality]));
  const elevatedAcc = accessories.filter((g) => rank[g.formality] >= topRank && ["watch", "belt", "bag", "tie"].includes(g.type))[0];
  const elevated2 =
    elevated ??
    (elevatedAcc ? { ids: [...baseIds, elevatedAcc.id], change: `adds a polished finish: ${elevatedAcc.name}`, gain: 1 } : null);
  let bold = swapIn((g) => sat(g.colourHex) * 3 + (g.pattern && !/plain|solid/i.test(g.pattern) ? 1 : 0), "more colour or pattern");
  if (bold && elevated2 && bold.ids.join() === elevated2.ids.join()) bold = null;
  const boldAcc = accessories.filter((g) => ["scarf", "jewellery", "sunglasses", "hat", "bag"].includes(g.type)).sort((x, y) => sat(y.colourHex) - sat(x.colourHex))[0];
  const boldOuter = outer.filter((g) => sat(g.colourHex) > 0.35)[0];
  const bold2 =
    bold ??
    (boldAcc ? { ids: [...baseIds, boldAcc.id], change: `adds a statement: ${boldAcc.name}`, gain: 1 } : !hasOuter && boldOuter ? { ids: [...baseIds, boldOuter.id], change: `adds a colourful layer: ${boldOuter.name}`, gain: 1 } : null);
  const fmt = (ids: string[]) => ids.map((id) => ({ id, name: byId.get(id)?.name }));
  const main = base.find((g) => SLOT_OF[g.type] === "top" || SLOT_OF[g.type] === "onePiece") ?? base[0];
  // always three versions: when the closet has no piece for one, it is a styling change plus a real-shop idea
  return {
    safe: { garment_ids: baseIds, pieces: fmt(baseIds), change: "as it is: the dependable version" },
    elevated: elevated2
      ? { garment_ids: elevated2.ids, pieces: fmt(elevated2.ids), change: elevated2.change }
      : { garment_ids: baseIds, pieces: fmt(baseIds), change: `same pieces, styled sharper: tuck in the ${main.name.toLowerCase()}, neat cuffs, plain shoes`, shop_idea: { query: `${topRank >= 2 ? "tailored" : "smart"} blazer`, why: "Nothing dressier in the same role is in the closet; search_shops can show real ones." } },
    bold: bold2
      ? { garment_ids: bold2.ids, pieces: fmt(bold2.ids), change: bold2.change }
      : { garment_ids: baseIds, pieces: fmt(baseIds), change: "same pieces, worn with intent: sleeves pushed up, one striking colour near the face", shop_idea: { query: `${["rust", "emerald", "cobalt"][baseIds.length % 3]} ${main.type === "shirt" || main.type === "top" ? "scarf" : "jacket"}`, why: "Nothing more colourful in the same role is in the closet; search_shops can show real ones." } },
  };
}

/* --------------------------- context for the model -------------------------- */

export async function memoryText(): Promise<string> {
  const m = await memory();
  const s = await settings();
  const lines = m.map((x) => `- (${x.kind}) ${x.text}`);
  if (s.dressStyle) lines.unshift(`- (fact) Likes to dress: ${s.dressStyle}`);
  if (s.city) lines.unshift(`- (fact) City: ${s.city.name}${s.city.country ? ", " + s.city.country : ""}`);
  return lines.length ? lines.join("\n") : "(nothing yet)";
}

export async function forgetMemory(id: string) {
  await del("memory", id);
}

export type { Look };
