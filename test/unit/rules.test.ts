import { test } from "node:test";
import assert from "node:assert/strict";
import type { Garment } from "../../src/lib/closet/types.ts";
import { combinations, duplicates, gaps, outfitsUnlocked, packTrip, planWeek, similarOwned, wearStats, warmthTarget, colourScore, tryOnSlot } from "../../src/lib/outfits/rules.ts";

let n = 0;
function g(p: Partial<Garment> & Pick<Garment, "type">): Garment {
  n++;
  return {
    id: p.id ?? `g${n}`, name: p.name ?? `${p.type} ${n}`, colour: p.colour ?? "white", colourHex: p.colourHex ?? "#f0f0f0",
    pattern: p.pattern ?? "plain", formality: p.formality ?? "casual", season: p.season ?? "all-season", fabric: p.fabric ?? "", warmth: p.warmth ?? 2,
    image: new Blob(), width: 1, height: 1, aiTagged: true, cutout: true, source: { file: "", box: null }, createdAt: p.createdAt ?? Date.now(), ...p,
  } as Garment;
}

const shirt = g({ id: "shirt", type: "shirt", formality: "smart-casual" });
const tee = g({ id: "tee", type: "tshirt" });
const chinos = g({ id: "chinos", type: "trousers", formality: "smart-casual", colourHex: "#c8b89a" });
const jeans = g({ id: "jeans", type: "jeans", colourHex: "#2d3b55" });
const dress = g({ id: "dress", type: "dress", colourHex: "#2a4b8d", formality: "smart-casual" });
const coat = g({ id: "coat", type: "coat", warmth: 5, formality: "smart-casual", colourHex: "#777777" });
const shoes = g({ id: "shoes", type: "shoes" });
const closet = [shirt, tee, chinos, jeans, dress, coat, shoes];

test("combinations: tops with bottoms, one-pieces alone, optional outer layer", () => {
  const all = combinations(closet);
  const keys = all.map((o) => o.garmentIds.join("+"));
  assert.ok(keys.includes("chinos+shirt"));
  assert.ok(keys.includes("dress"));
  assert.ok(keys.includes("dress+coat"));
  assert.ok(!keys.some((k) => k.includes("dress") && (k.includes("shirt") || k.includes("jeans"))), "a dress never pairs with a top or bottom");
  assert.equal(all.length, 2 * 2 + 1 + (2 * 2 + 1)); // bases + bases with the coat
  assert.ok(all.every((o) => o.shoesId === "shoes"));
});

test("unavailable and excluded pieces are never used", () => {
  const laundry = { ...shirt, status: "laundry" as const };
  const all = combinations([laundry, tee, chinos], { exclude: ["tee"] });
  assert.equal(all.length, 0);
  const wish = { ...tee, wishlist: true };
  assert.equal(combinations([wish, chinos]).length, 0);
});

test("formality: formal occasion drops casual pieces", () => {
  const formalShirt = g({ id: "fs", type: "shirt", formality: "formal" });
  const formalTrousers = g({ id: "ft", type: "trousers", formality: "formal" });
  const all = combinations([tee, jeans, formalShirt, formalTrousers], { formality: "formal" });
  assert.deepEqual(all.map((o) => o.garmentIds.join("+")), ["ft+fs"]);
});

test("weather: cold needs an outer layer, heat rules out the coat", () => {
  const cold = combinations(closet, { weather: { max: 6, min: 1, rain: 0 } });
  assert.ok(cold.length > 0 && cold.every((o) => o.garmentIds.includes("coat")));
  const hot = combinations(closet, { weather: { max: 34, min: 27, rain: 0 } });
  assert.ok(hot.length > 0 && hot.every((o) => !o.garmentIds.includes("coat")));
  assert.equal(warmthTarget({ max: 34, min: 27, rain: 0 }).needOuter, false);
});

test("mustInclude and rejected outfits", () => {
  const r = combinations(closet, { mustInclude: ["jeans"] });
  assert.ok(r.length > 0 && r.every((o) => o.garmentIds.includes("jeans")));
  const rejected = combinations(closet, { mustInclude: ["dress"], rejected: ["dress"] });
  assert.deepEqual(rejected.map((o) => o.garmentIds.join("+")), ["dress+coat"]);
});

test("purchase counts come from the same rules", () => {
  // a new bottom pairs with both tops, with and without the coat: 4 outfits
  assert.equal(outfitsUnlocked(closet, { type: "skirt", colour: "black", colourHex: "#111111", formality: "casual" }), 4);
  // a new one-piece: alone and with the coat
  assert.equal(outfitsUnlocked(closet, { type: "dress", colour: "black", colourHex: "#111111", formality: "casual" }), 2);
  const list = gaps(closet);
  assert.ok(list.length > 0 && list[0].unlocks >= list.at(-1)!.unlocks);
  assert.ok(list.filter((c) => c.kind === "adds").every((c) => c.unlocks === outfitsUnlocked(closet, c)));
});

test("similar owned and duplicates", () => {
  assert.deepEqual(similarOwned(closet, { type: "jeans", colourHex: "#2e3c58" }).map((x) => x.id), ["jeans"]);
  const dup = g({ id: "jeans2", type: "jeans", colourHex: "#2b3a52" });
  assert.deepEqual(duplicates([...closet, dup]).map(([a, b]) => a.id + "/" + b.id), ["jeans/jeans2"]);
});

test("wear statistics use only recorded data", () => {
  const now = "2026-12-23";
  const fresh = g({ type: "shirt", createdAt: Date.parse("2026-12-20") });
  assert.deepEqual(wearStats(fresh, now), { wears: 0, lastWorn: null, daysSince: null, costPerWear: null, neglected: false });
  const old = g({ type: "shirt", price: 3000, wears: ["2026-01-10", "2026-03-01", "2026-08-01"] });
  const s = wearStats(old, now);
  assert.equal(s.wears, 3);
  assert.equal(s.costPerWear, 1000);
  assert.equal(s.lastWorn, "2026-08-01");
  assert.equal(s.daysSince, 144);
  assert.equal(s.neglected, true);
});

test("week plan avoids repeating pieces when it can", () => {
  const days = ["2026-12-28", "2026-12-29", "2026-12-30"].map((date) => ({ date, need: {} }));
  const plan = planWeek(closet, days);
  const firstTwo = plan.slice(0, 2).map((p) => p.outfit!.garmentIds);
  assert.ok(!firstTwo[1].some((id) => firstTwo[0].includes(id)), "day two shares no piece with day one");
});

test("trip packing reuses pieces and never repeats an outfit two days running", () => {
  const days = ["2027-01-02", "2027-01-03", "2027-01-04"].map((date) => ({ date, need: {} }));
  const { plan, packed } = packTrip(closet, days);
  assert.ok(packed.length <= 7);
  for (let i = 1; i < plan.length; i++) assert.notEqual(plan[i].outfit!.garmentIds.join(), plan[i - 1].outfit!.garmentIds.join());
});

test("colour harmony and try-on slots", () => {
  assert.equal(colourScore(["#ffffff", "#000000", "#ff0000"]), 1);
  assert.ok(colourScore(["#ff0000", "#00ff00"]) < 1);
  assert.equal(tryOnSlot("shoes"), null);
  assert.equal(tryOnSlot("saree"), "one-piece");
  assert.equal(tryOnSlot("coat"), "outer");
});

test("what to buy next: one idea per type, covering bottoms, shoes, a layer and something formal", () => {
  // four pieces, like the visitor on 24 Dec
  const four = [
    g({ id: "t1", type: "tshirt", colour: "grey", colourHex: "#8a8a8a", formality: "casual" }),
    g({ id: "s1", type: "shirt", colour: "light blue", colourHex: "#a9c4e0", formality: "smart-casual" }),
    g({ id: "j1", type: "jeans", colour: "blue", colourHex: "#3b5a80", formality: "casual" }),
    g({ id: "k1", type: "kurta", colour: "rust", colourHex: "#a0522d", formality: "festive" }),
  ];
  const list = gaps(four);
  const types = list.map((i) => i.type);
  assert.equal(new Set(types).size, types.length, `one per type: ${types}`);
  assert.ok(list.some((i) => ["trousers", "jeans", "skirt"].includes(i.type)), "a bottom");
  assert.ok(list.some((i) => i.type === "shoes"), "shoes");
  assert.ok(list.some((i) => ["jacket", "sweater", "coat"].includes(i.type)), "a layer");
  assert.ok(list.some((i) => i.formality === "formal"), "something formal");
  assert.ok(list.length <= 6);
});
