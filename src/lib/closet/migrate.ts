/**
 * One-time upgrade of a closet saved by an older version:
 *  - "Accessory" pieces get their own type (bag, belt, watch, jewellery, sunglasses, hat, scarf, tie)
 *    from their name, so they move to the accessories cupboard;
 *  - pictures that show a face or skin are flagged "Needs a new photo" (and never tried on).
 */
import { all, del, getMeta, listGarments, setMeta, updateGarment } from "./db";
import type { Look } from "../model";
import { isAccessory, normaliseType, type Garment, type GarmentType } from "./types";

const KEY = "migrate:accessories:v2";

export function typeFromName(name: string, current: GarmentType): GarmentType {
  if (current !== "accessory" && current !== "other") return current;
  for (const w of name.toLowerCase().split(/[^a-z]+/).reverse()) {
    if (!w) continue;
    const t = normaliseType(w);
    if (t !== "other" && (isAccessory(t) || current === "other")) return t;
  }
  return current;
}

/** Saved looks with the same pieces on the same person: keep one (favourite, else newest). */
export async function dedupeLooks() {
  const looks = await all<Look>("looks");
  const groups = new Map<string, Look[]>();
  for (const l of looks) {
    const k = `${l.personId}|${[...l.garmentIds, ...l.extraIds].sort().join()}`;
    groups.set(k, [...(groups.get(k) ?? []), l]);
  }
  let removed = 0;
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => Number(b.favourite) - Number(a.favourite) || b.createdAt - a.createdAt);
    for (const l of g.slice(1)) {
      await del("looks", l.id);
      removed++;
    }
  }
  return removed;
}

export async function migrateCloset() {
  if (!(await getMeta<boolean>("migrate:looks:v1"))) {
    await dedupeLooks();
    await setMeta("migrate:looks:v1", true);
  }
  if (await getMeta<boolean>(KEY)) return;
  const items = await listGarments();
  let showsPerson: ((b: Blob) => Promise<boolean>) | null = null;
  try {
    showsPerson = (await import("../figure/person")).showsPerson;
  } catch {
    showsPerson = null;
  }
  for (const g of items) {
    const patch: Partial<Garment> = {};
    const t = typeFromName(g.name, g.type);
    if (t !== g.type) patch.type = t;
    if (!g.needsPhoto && showsPerson) {
      try {
        if (await showsPerson(g.image)) patch.needsPhoto = true;
      } catch {
        /* the model could not run: try again next visit */
        return;
      }
    }
    if (Object.keys(patch).length) await updateGarment(g.id, patch);
  }
  await setMeta(KEY, true);
}
