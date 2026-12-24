/**
 * Outfit rules, all in plain code so they can be tested and never invent anything:
 * which garments can be worn together, what suits the weather and the occasion,
 * how many new outfits a purchase would create, and wear statistics.
 */
import type { Garment, GarmentType } from "../closet/types";

export type Slot = "top" | "bottom" | "onePiece" | "outer" | "shoes" | "extra";

export const SLOT_OF: Record<GarmentType, Slot> = {
  top: "top",
  tshirt: "top",
  shirt: "top",
  sweater: "top",
  kurta: "top",
  jacket: "outer",
  coat: "outer",
  dress: "onePiece",
  saree: "onePiece",
  lehenga: "onePiece",
  skirt: "bottom",
  trousers: "bottom",
  jeans: "bottom",
  shorts: "bottom",
  shoes: "shoes",
  bag: "extra",
  belt: "extra",
  watch: "extra",
  jewellery: "extra",
  sunglasses: "extra",
  hat: "extra",
  scarf: "extra",
  tie: "extra",
  accessory: "extra",
  dupatta: "extra",
  other: "extra",
};

/** Layering order for try-on: bottom, then top, then the outer layer. */
export const LAYER_ORDER: Slot[] = ["bottom", "onePiece", "top", "outer"];

/** Engine category used by try-on engines that need one. */
export function tryOnSlot(t: GarmentType): "top" | "bottom" | "one-piece" | "outer" | null {
  const s = SLOT_OF[t];
  if (s === "top") return "top";
  if (s === "bottom") return "bottom";
  if (s === "onePiece") return "one-piece";
  if (s === "outer") return "outer";
  return null; // shoes, bags, jewellery: shown beside the figure
}

export const FORMALITY_RANK = { casual: 0, "smart-casual": 1, formal: 2, festive: 2 } as const;

export interface Weather {
  /** daily max and min, °C */
  max: number;
  min: number;
  /** chance of rain, 0..100 */
  rain: number;
  /** precipitation, mm */
  precip?: number;
  wind?: number;
  code?: number;
}

export interface Need {
  formality?: "casual" | "smart-casual" | "formal" | "festive";
  weather?: Weather;
  /** garment that must be in every outfit (rescue, "try the blue shirt") */
  mustInclude?: string[];
  /** garments the visitor ruled out */
  exclude?: string[];
  /** outfits (sorted garment ids joined by "+") the visitor rejected */
  rejected?: string[];
  /** don't repeat these garments (week planning) */
  avoid?: string[];
}

export interface Outfit {
  /** wearable layers, in try-on order */
  garmentIds: string[];
  shoesId?: string;
  score: number;
  notes: string[];
}

export const outfitKey = (ids: string[]) => [...ids].sort().join("+");

export const isAvailable = (g: Garment) => !g.wishlist && (g.status ?? "available") === "available";

/** Warmth an outfit should add up to for a day (1 light .. 5 heavy per piece). */
export function warmthTarget(w: Weather): { min: number; max: number; needOuter: boolean } {
  const feel = (w.max * 2 + w.min) / 3;
  if (feel >= 28) return { min: 1, max: 4, needOuter: false };
  if (feel >= 22) return { min: 2, max: 5, needOuter: false };
  if (feel >= 16) return { min: 3, max: 7, needOuter: false };
  if (feel >= 9) return { min: 5, max: 9, needOuter: true };
  return { min: 7, max: 12, needOuter: true };
}

const warmthOf = (g: Garment) => (Number.isFinite(g.warmth) ? g.warmth : 3);

/** Rough colour harmony from hex: neutrals go with anything, close hues and opposites work. */
export function colourScore(hexes: string[]): number {
  const hsl = hexes.map(toHsl).filter(Boolean) as { h: number; s: number; l: number }[];
  const chromatic = hsl.filter((c) => c.s > 0.25 && c.l > 0.12 && c.l < 0.9);
  if (chromatic.length <= 1) return 1;
  let worst = 1;
  for (let i = 0; i < chromatic.length; i++)
    for (let j = i + 1; j < chromatic.length; j++) {
      const d = Math.abs(chromatic[i].h - chromatic[j].h);
      const dh = Math.min(d, 360 - d);
      // analogous (<35°) or complementary (150..210°) read as intended; 60..120° can clash
      const s = dh < 35 ? 1 : dh > 150 ? 0.85 : dh > 120 ? 0.7 : 0.5;
      worst = Math.min(worst, s);
    }
  return worst;
}

function toHsl(hex: string) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255,
    g = ((n >> 8) & 255) / 255,
    b = (n & 255) / 255;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

/** Every structurally possible outfit: (top + bottom | one-piece) [+ outer], best shoes added. */
export function combinations(closet: Garment[], need: Need = {}): Outfit[] {
  const ok = closet.filter((g) => isAvailable(g) && !need.exclude?.includes(g.id));
  const by = (s: Slot) => ok.filter((g) => SLOT_OF[g.type] === s);
  const tops = by("top"),
    bottoms = by("bottom"),
    ones = by("onePiece"),
    outers = by("outer"),
    shoes = by("shoes");
  const bases: Garment[][] = [];
  for (const b of bottoms) for (const t of tops) bases.push([b, t]);
  for (const o of ones) bases.push([o]);
  // a kurta can be worn on its own only with a bottom; a saree or dress stands alone
  const withOuter: Garment[][] = [];
  for (const base of bases) {
    withOuter.push(base);
    for (const o of outers) withOuter.push([...base, o]);
  }
  const out: Outfit[] = [];
  for (const set of withOuter) {
    const ids = set.map((g) => g.id);
    if (need.mustInclude?.length && !need.mustInclude.every((id) => ids.includes(id))) continue;
    if (need.rejected?.includes(outfitKey(ids))) continue;
    const r = scoreOutfit(set, need);
    if (r.score <= 0) continue;
    const shoe = pickShoes(shoes, set, need);
    out.push({ garmentIds: ids, shoesId: shoe?.id, score: r.score, notes: r.notes });
  }
  return out.sort((a, b) => b.score - a.score);
}

function pickShoes(shoes: Garment[], set: Garment[], need: Need) {
  if (!shoes.length) return undefined;
  const f = need.formality ? FORMALITY_RANK[need.formality] : avgFormality(set);
  return [...shoes].sort((a, b) => Math.abs(FORMALITY_RANK[a.formality] - f) - Math.abs(FORMALITY_RANK[b.formality] - f))[0];
}

const avgFormality = (set: Garment[]) => set.reduce((s, g) => s + FORMALITY_RANK[g.formality], 0) / Math.max(1, set.length);

export function scoreOutfit(set: Garment[], need: Need): { score: number; notes: string[] } {
  const notes: string[] = [];
  let score = 1;
  // formality: every piece within one step of the occasion
  if (need.formality) {
    const want = FORMALITY_RANK[need.formality];
    for (const g of set) {
      const d = Math.abs(FORMALITY_RANK[g.formality] - want);
      if (d >= 2) return { score: 0, notes: [`${g.name} is too ${FORMALITY_RANK[g.formality] > want ? "dressy" : "casual"}`] };
      if (d === 1) {
        score *= 0.75;
        notes.push(`${g.name} is a step ${FORMALITY_RANK[g.formality] > want ? "dressier" : "more casual"} than the occasion`);
      }
    }
    if (need.formality === "festive" && !set.some((g) => g.formality === "festive")) score *= 0.8;
  } else {
    // pieces should agree with each other
    const fs = set.map((g) => FORMALITY_RANK[g.formality]);
    if (Math.max(...fs) - Math.min(...fs) >= 2) {
      score *= 0.5;
      notes.push("mixes very casual and very formal pieces");
    }
  }
  // weather
  if (need.weather) {
    const t = warmthTarget(need.weather);
    const w = set.reduce((s, g) => s + warmthOf(g), 0);
    const hasOuter = set.some((g) => SLOT_OF[g.type] === "outer");
    if (w < t.min) {
      if (t.needOuter && !hasOuter) return { score: 0, notes: [`too light for ${Math.round(need.weather.min)}–${Math.round(need.weather.max)}°C`] };
      score *= 0.6;
      notes.push("a little light for the temperature");
    }
    if (w > t.max) {
      if (need.weather.max >= 26) return { score: 0, notes: [`too warm for ${Math.round(need.weather.max)}°C`] };
      score *= 0.7;
      notes.push("may be warm");
    }
    if (need.weather.rain >= 50) {
      const long = set.filter((g) => g.type === "saree" || g.type === "lehenga" || (g.fabric ?? "").match(/silk|suede|velvet/i));
      if (long.length) {
        score *= 0.65;
        notes.push(`${long[0].name} is risky in rain`);
      }
      if (hasOuter) score *= 1.1;
    }
    const seasonClash = set.find((g) => (g.season === "winter" && need.weather!.max >= 27) || (g.season === "summer" && need.weather!.max <= 10));
    if (seasonClash) {
      score *= 0.6;
      notes.push(`${seasonClash.name} is a ${seasonClash.season} piece`);
    }
  }
  score *= 0.6 + 0.4 * colourScore(set.map((g) => g.colourHex));
  // gently favour pieces worn less recently, and avoid repeats when asked
  for (const g of set) {
    if (need.avoid?.includes(g.id)) score *= 0.35;
    const last = lastWorn(g);
    if (last && daysBetween(last, today()) < 3) score *= 0.85;
  }
  return { score: Math.round(score * 1000) / 1000, notes };
}

/* ------------------------------- purchases -------------------------------- */

export interface Candidate {
  type: GarmentType;
  colourHex: string;
  colour: string;
  formality: Garment["formality"];
  season?: Garment["season"];
  warmth?: number;
}

/** New outfits a candidate purchase would add to the closet, counted by the same rules. */
export function outfitsUnlocked(closet: Garment[], c: Candidate, need: Need = {}): number {
  const candidate: Garment = {
    id: "__candidate__",
    name: `${c.colour} ${c.type}`,
    type: c.type,
    colour: c.colour,
    colourHex: c.colourHex,
    pattern: "plain",
    formality: c.formality,
    season: c.season ?? "all-season",
    fabric: "",
    warmth: c.warmth ?? 3,
    image: new Blob(),
    width: 1,
    height: 1,
    aiTagged: false,
    cutout: false,
    source: { file: "", box: null },
    createdAt: 0,
  };
  return combinations([...closet, candidate], { ...need, mustInclude: ["__candidate__"] }).length;
}

/**
 * Closet gaps, best first. At most one idea per garment type (its best colour and formality),
 * and the list covers a bottom, shoes, a layer and something formal whenever those help.
 * `unlocks` is new outfits (same rules as the stylist); for shoes it is outfits they complete.
 */
export type Idea = Candidate & { unlocks: number; kind: "adds" | "completes" };
const NEUTRALS = [
  { colour: "white", colourHex: "#f2f0eb" },
  { colour: "black", colourHex: "#1c1c1e" },
  { colour: "navy", colourHex: "#1f2a44" },
  { colour: "beige", colourHex: "#cdb79a" },
  { colour: "denim blue", colourHex: "#3b5a80" },
];
const SHOE_COLOURS = [
  { colour: "white", colourHex: "#f2f0eb" },
  { colour: "black", colourHex: "#1c1c1e" },
  { colour: "tan", colourHex: "#a8754a" },
];
const FORMALITIES: Garment["formality"][] = ["casual", "smart-casual", "formal"];
/** the colours each kind of piece is most useful in, best first */
const PREFERRED: Partial<Record<GarmentType, string[]>> = {
  shirt: ["white", "navy", "black"],
  tshirt: ["white", "black", "navy"],
  kurta: ["white", "navy", "beige"],
  trousers: ["beige", "navy", "black"],
  jeans: ["denim blue", "black"],
  skirt: ["black", "beige", "navy"],
  jacket: ["navy", "black", "beige"],
  sweater: ["navy", "beige", "black"],
  coat: ["beige", "black", "navy"],
  dress: ["black", "navy", "white"],
  shoes: ["tan", "white", "black"],
};
const LAYER: GarmentType[] = ["jacket", "sweater", "coat"];
const BOTTOM: GarmentType[] = ["trousers", "jeans", "skirt"];

/** outfits a pair of shoes would finish: those with no shoes, or none near their formality */
function shoesComplete(closet: Garment[], c: Candidate, need: Need) {
  const f = FORMALITY_RANK[c.formality];
  return combinations(closet, need).filter((o) => {
    const set = o.garmentIds.map((id) => closet.find((g) => g.id === id)!).filter(Boolean);
    const want = avgFormality(set);
    if (Math.abs(f - want) > 0.75) return false;
    const have = o.shoesId ? closet.find((g) => g.id === o.shoesId) : undefined;
    return !have || Math.abs(FORMALITY_RANK[have.formality] - want) > 0.75;
  }).length;
}

export function gaps(closet: Garment[], need: Need = {}): Idea[] {
  const types: GarmentType[] = ["shirt", "tshirt", "kurta", "trousers", "jeans", "skirt", "jacket", "sweater", "coat", "dress", "shoes"];
  const best = new Map<GarmentType, Idea>();
  const usual = closet.length ? Math.round(avgFormality(closet)) : 0;
  const rank = (type: GarmentType, colour: string, f: Garment["formality"]) => {
    const order = PREFERRED[type] ?? [];
    const ci = order.indexOf(colour);
    return (ci < 0 ? 9 : ci) + Math.abs(FORMALITY_RANK[f] - usual) * 0.5;
  };
  for (const type of types)
    for (const col of type === "shoes" ? SHOE_COLOURS : NEUTRALS)
      for (const f of type === "jeans" ? (["casual"] as Garment["formality"][]) : FORMALITIES) {
        if (closet.some((g) => g.type === type && g.formality === f && hueClose(g.colourHex, col.colourHex))) continue; // already owned
        const c: Candidate = { type, ...col, formality: f };
        const unlocks = type === "shoes" ? shoesComplete(closet, c, need) : outfitsUnlocked(closet, c, need);
        if (unlocks <= 0) continue;
        const prev = best.get(type);
        // ties go to the most useful colour for that piece, at the closet's usual formality
        if (!prev || unlocks > prev.unlocks || (unlocks === prev.unlocks && rank(type, col.colour, f) < rank(type, prev.colour, prev.formality)))
          best.set(type, { ...c, unlocks, kind: type === "shoes" ? "completes" : "adds" });
      }
  // no formal pieces at all: the layer idea is a formal one (a blazer) when that helps
  if (!closet.some((g) => g.formality === "formal")) {
    for (const col of [NEUTRALS[2], NEUTRALS[1]]) {
      const c: Candidate = { type: "jacket", ...col, formality: "formal" };
      const unlocks = outfitsUnlocked(closet, c, need);
      if (unlocks > 0 && (!best.get("jacket") || best.get("jacket")!.formality !== "formal")) {
        best.set("jacket", { ...c, unlocks, kind: "adds" });
        break;
      }
    }
  }
  const all = [...best.values()].sort((a, b) => b.unlocks - a.unlocks);
  const pick = (ok: (i: Idea) => boolean) => all.find(ok);
  const must = [pick((i) => BOTTOM.includes(i.type)), pick((i) => i.type === "shoes"), pick((i) => LAYER.includes(i.type)), pick((i) => i.formality === "formal")].filter(Boolean) as Idea[];
  const out: Idea[] = [];
  for (const i of [...must, ...all]) if (!out.includes(i) && out.length < 6) out.push(i);
  return out.sort((a, b) => b.unlocks - a.unlocks);
}

/** Varied ideas: one per type and colour (best formality), at most two per type, best first. */
export function varied<T extends Candidate & { unlocks: number }>(sorted: T[], max = 8): T[] {
  const seen = new Set<string>();
  const perType = new Map<string, number>();
  const out: T[] = [];
  for (const c of sorted) {
    const k = `${c.type}|${c.colour}`;
    if (seen.has(k) || (perType.get(c.type) ?? 0) >= 2) continue;
    seen.add(k);
    perType.set(c.type, (perType.get(c.type) ?? 0) + 1);
    out.push(c);
    if (out.length >= max) break;
  }
  return out;
}

function hueClose(a: string, b: string) {
  const x = toHsl(a),
    y = toHsl(b);
  if (!x || !y) return false;
  if (x.s < 0.2 && y.s < 0.2) return Math.abs(x.l - y.l) < 0.25;
  const d = Math.abs(x.h - y.h);
  return Math.min(d, 360 - d) < 25 && Math.abs(x.l - y.l) < 0.25;
}

/** Owned pieces that are close to a candidate ("you already own something like this"). */
export function similarOwned(closet: Garment[], c: { type: GarmentType; colourHex: string }) {
  return closet.filter((g) => !g.wishlist && SLOT_OF[g.type] === SLOT_OF[c.type] && (g.type === c.type || SLOT_OF[g.type] !== "extra") && hueClose(g.colourHex, c.colourHex));
}

/** Likely duplicates already in the closet (same type, close colour). */
export function duplicates(closet: Garment[]): [Garment, Garment][] {
  const pairs: [Garment, Garment][] = [];
  for (let i = 0; i < closet.length; i++)
    for (let j = i + 1; j < closet.length; j++) {
      const a = closet[i],
        b = closet[j];
      if (a.type === b.type && hueClose(a.colourHex, b.colourHex) && (a.pattern || "").toLowerCase() === (b.pattern || "").toLowerCase()) pairs.push([a, b]);
    }
  return pairs;
}

/* --------------------------------- wear ----------------------------------- */

/** Today in the visitor's own time zone, YYYY-MM-DD. */
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
export function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}
export const lastWorn = (g: Garment) => (g.wears?.length ? [...g.wears].sort().at(-1)! : null);

export interface WearStats {
  wears: number;
  lastWorn: string | null;
  /** days since last recorded wear; null when never recorded */
  daysSince: number | null;
  /** price / wears, only when both are known */
  costPerWear: number | null;
  /** no wear recorded in the last 90 days, and owned (added) at least 90 days ago or worn before */
  neglected: boolean;
}

export function wearStats(g: Garment, now = today()): WearStats {
  const wears = g.wears?.length ?? 0;
  const last = lastWorn(g);
  const daysSince = last ? daysBetween(last, now) : null;
  const ownedDays = daysBetween(g.purchaseDate || new Date(g.createdAt).toISOString().slice(0, 10), now);
  const neglected = last ? daysSince! >= 90 : ownedDays >= 90 && (g.wears !== undefined || !!g.purchaseDate);
  const costPerWear = g.price && wears ? Math.round((g.price / wears) * 100) / 100 : null;
  return { wears, lastWorn: last, daysSince, costPerWear, neglected };
}

/** Least recently worn first: never-recorded pieces, then oldest last wear. */
export function neglectedFirst(closet: Garment[]) {
  return [...closet]
    .filter((g) => !g.wishlist && SLOT_OF[g.type] !== "extra" && SLOT_OF[g.type] !== "shoes")
    .sort((a, b) => (lastWorn(a) ?? "0000") .localeCompare(lastWorn(b) ?? "0000") || a.createdAt - b.createdAt);
}

/* ------------------------------ week planning ------------------------------ */

/** One outfit per day with as few repeated pieces as the closet allows. */
export function planWeek(closet: Garment[], days: { date: string; need: Need }[]): { date: string; outfit: Outfit | null; reason?: string }[] {
  const used: string[] = [];
  return days.map((d) => {
    const list = combinations(closet, { ...d.need, avoid: [...(d.need.avoid ?? []), ...used] });
    const best = list[0] ?? null;
    if (best) used.push(...best.garmentIds);
    return { date: d.date, outfit: best, reason: best ? undefined : "No available combination suits this day." };
  });
}

/** Pack the fewest pieces that cover every day of a trip, re-wearing where possible. */
export function packTrip(closet: Garment[], days: { date: string; need: Need }[]) {
  const packed = new Set<string>();
  const plan: { date: string; outfit: Outfit | null }[] = [];
  for (const d of days) {
    const list = combinations(closet, d.need);
    // prefer outfits that reuse packed pieces, without wearing the exact same outfit twice in a row
    const prev = plan.at(-1)?.outfit;
    const ranked = list
      .map((o) => ({ o, reuse: o.garmentIds.filter((id) => packed.has(id)).length }))
      .filter(({ o }) => !prev || outfitKey(o.garmentIds) !== outfitKey(prev.garmentIds))
      .sort((a, b) => b.reuse - a.reuse || b.o.score - a.o.score);
    const pick = ranked[0]?.o ?? null;
    pick?.garmentIds.forEach((id) => packed.add(id));
    if (pick?.shoesId) packed.add(pick.shoesId);
    plan.push({ date: d.date, outfit: pick });
  }
  return { plan, packed: [...packed] };
}
