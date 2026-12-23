// Accessories get their own types from their names, and their own cupboard.
import { test } from "node:test";
import assert from "node:assert/strict";
import { typeFromName } from "../../src/lib/closet/migrate.ts";
import { isAccessory, normaliseType, WARDROBE_SECTIONS, ACCESSORY_SECTIONS, GARMENT_TYPES } from "../../src/lib/closet/types.ts";

test("old accessories move to specific types by name", () => {
  assert.equal(typeFromName("Brown leather belt", "accessory"), "belt");
  assert.equal(typeFromName("Gold hoop earrings", "accessory"), "jewellery");
  assert.equal(typeFromName("Aviator sunglasses", "accessory"), "sunglasses");
  assert.equal(typeFromName("Steel watch", "accessory"), "watch");
  assert.equal(typeFromName("Black tote", "other"), "bag");
  assert.equal(typeFromName("Silk scarf", "accessory"), "scarf");
  assert.equal(typeFromName("Something shiny", "accessory"), "accessory");
  assert.equal(typeFromName("White shirt", "shirt"), "shirt", "clothes keep their type");
});

test("every type is in exactly one cupboard section", () => {
  for (const t of GARMENT_TYPES) {
    const inW = WARDROBE_SECTIONS.filter((s) => s.types.includes(t)).length;
    const inA = ACCESSORY_SECTIONS.filter((s) => s.types.includes(t)).length;
    assert.equal(inW + inA, 1, `${t} is in ${inW + inA} sections`);
    assert.equal(inA === 1, isAccessory(t), `${t}: accessory cupboard and isAccessory agree`);
  }
});

test("names normalise to accessory types", () => {
  assert.equal(normaliseType("necklace"), "jewellery");
  assert.equal(normaliseType("cap"), "hat");
  assert.equal(normaliseType("clutch"), "bag");
});
