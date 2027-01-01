// A layer passes only if every part passes: no average can hide a wrong type or length.
import { test } from "node:test";
import assert from "node:assert/strict";
import { judge, garmentTitle, dressTitle, expectedLength } from "../../src/lib/tryon/judge.ts";

const good = { person: { face: 90, skin: 92, hair: 88, body: 85 }, garment: { type: 90, colour: 88, pattern: 90, length: 88, details: 80 }, anatomy: 90 };

test("a good result passes", () => assert.equal(judge(good).pass, true));

test("shorts that came out as long trousers fail even with a high average", () => {
  const r = judge({ ...good, garment: { ...good.garment, length: 20 }, seenLength: "full length, to the ankle" }, { name: "Navy athletic shorts", length: "above the knee" });
  assert.ok(r.score >= 76, `average ${r.score}`);
  assert.equal(r.pass, false);
  assert.match(r.failed.join(" "), /Wrong length: it should be above the knee, but it came out full length/);
});

test("a wrong garment type fails on its own", () => {
  const r = judge({ ...good, garment: { ...good.garment, type: 40 }, seenType: "long trousers" }, { name: "Navy athletic shorts" });
  assert.equal(r.pass, false);
  assert.match(r.failed[0], /came out as long trousers/);
});

test("titles say the length", () => {
  assert.equal(garmentTitle({ name: "Navy athletic shorts", type: "shorts", colour: "navy" }), "Navy athletic shorts, above the knee");
  assert.equal(garmentTitle({ name: "Athletic shorts", type: "shorts", colour: "navy" }), "Navy athletic shorts, above the knee");
  assert.equal(garmentTitle({ name: "Black midi skirt", type: "skirt", colour: "black" }), "Black midi skirt");
  assert.equal(expectedLength("dress", "Blue maxi dress"), "maxi");
});

test("a dress with the photo's trousers still under it fails, whatever the scores; bare legs pass", () => {
  const ask = { name: "Blue dress", alone: true };
  assert.equal(judge({ ...good, legsCoveredBy: "brown trousers" }, ask).pass, false);
  assert.equal(judge({ ...good, legsCoveredBy: "bare legs" }, ask).pass, true);
  assert.equal(judge({ ...good, legsCoveredBy: "navy trousers" }, { name: "Striped shirt" }).pass, true);
});

test("a dress title always says its length and that it is worn on its own, within 120 characters", () => {
  assert.match(dressTitle({ name: "Periwinkle blue shift dress", colour: "blue" }), /knee-length, worn on its own with bare legs/);
  assert.match(dressTitle({ name: "Green maxi dress", colour: "green" }), /full-length, worn on its own, replacing/);
  assert.match(dressTitle({ name: "Red dress", colour: "red", width: 300, height: 900 }), /full-length/);
  assert.ok(dressTitle({ name: "A very long descriptive name for a light blue belted summer dress", colour: "blue" }).length <= 120);
});
