/**
 * Products from shops, in the browser: search through our server, and "See it on me", which
 * keeps the product as a "Not owned: trying" piece and tries it on through the normal path.
 */
import { saveGarments, listGarments } from "../closet/db";
import { birefnetMask, cutOut } from "../closet/cutout";
import { trimAlpha, toBlob } from "../closet/image";
import type { Garment } from "../closet/types";
import { localiseReset } from "../reset";
import type { Product, SearchResult, ShopQuery } from "./types";

/** The last list shown, so "try that on" means its best match. */
export let lastProducts: Product[] = [];

export async function searchShops(q: ShopQuery): Promise<{ products: Product[]; refused?: boolean; error?: string; kind?: SearchResult["kind"]; message?: string }> {
  const r = await fetch("/api/shops/search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(q) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { products: [], error: localiseReset(j.error ?? "The shops could not be searched just now.", j.resetAt) };
  lastProducts = j.products ?? [];
  return { products: lastProducts, refused: j.refused, kind: j.kind, message: j.message };
}

export const productImageUrl = (src: string) => `/api/shops/image?url=${encodeURIComponent(src)}`;

async function canvasOf(blob: Blob) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext("2d")!.drawImage(bmp, 0, 0);
  bmp.close();
  return c;
}

/**
 * The clearest picture of only the garment: the first product picture with no person in it;
 * if every picture shows a model, the garment is isolated from the first one (no skin, face or
 * hair kept). The server checks the picture again before any try-on.
 */
export async function productPicture(p: Product): Promise<{ canvas: HTMLCanvasElement; isolated: boolean }> {
  const { personRegions } = await import("../figure/person");
  let first: { c: HTMLCanvasElement; r: Awaited<ReturnType<typeof personRegions>> } | null = null;
  for (const src of p.images.slice(0, 5)) {
    const r = await fetch(productImageUrl(src));
    if (!r.ok) continue;
    const c = await canvasOf(await r.blob());
    const regions = await personRegions(c).catch(() => null);
    if (regions && !regions.hasPerson) {
      const cut = await cutOut(c, undefined, 1400).catch(() => null);
      return { canvas: cut?.confident ? cut.canvas : c, isolated: false };
    }
    first ??= { c, r: regions ?? { hasPerson: true as const, at: () => 0 } };
  }
  if (!first) throw new Error("The shop's pictures could not be loaded.");
  if (!first.r.hasPerson) return { canvas: first.c, isolated: false };
  // every picture has a model: keep only the clothes
  const c = first.c;
  const bir = await birefnetMask(c).catch(() => null);
  const g = c.getContext("2d", { willReadFrequently: true })!;
  const img = g.getImageData(0, 0, c.width, c.height);
  let kept = 0;
  const at = first.r.at;
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) {
      const i = y * c.width + x;
      const k = at(x, y);
      const on = k === 4 || (p.type === "shoes" && k === 5);
      const a = on ? (bir ? bir.data[i] : 255) : 0;
      img.data[i * 4 + 3] = a;
      if (a > 128) kept++;
    }
  if (kept < c.width * c.height * 0.04) throw new Error("The garment could not be separated from the model in the shop's pictures. Paste a link to a plainer picture, or a screenshot.");
  g.putImageData(img, 0, 0);
  return { canvas: trimAlpha(c, 1400).canvas, isolated: true };
}

/** Keep a product as "Not owned: trying" (reuses it if already kept). */
export async function keepProduct(p: Product): Promise<Garment> {
  const have = (await listGarments()).find((g) => g.shop?.productId === p.id);
  if (have) return have;
  const { canvas } = await productPicture(p);
  const blob = (await toBlob(canvas, "image/webp", 0.9).catch(() => null)) ?? (await toBlob(canvas, "image/png"));
  const colour = p.colours[0] ?? "";
  const g: Garment = {
    id: `shop-${p.id.replace(/[^a-z0-9]+/gi, "-")}`,
    name: p.title.replace(/^(rare rabbit|rareism|snitch)\s+(men's|women's|men|women)\s+/i, "").slice(0, 60),
    type: p.type,
    colour,
    colourHex: "#8a8178",
    pattern: "",
    formality: p.formality,
    season: "all-season",
    fabric: "",
    warmth: 3,
    image: blob,
    width: canvas.width,
    height: canvas.height,
    aiTagged: false,
    cutout: true,
    source: { file: p.url, box: null },
    createdAt: Date.now(),
    status: "available",
    wears: [],
    visibility: "clear",
    wishlist: true,
    price: p.price,
    currency: "₹",
    brand: p.shop,
    shop: { productId: p.id, name: p.shop, url: p.url, price: p.price, pieces: p.pieces },
  };
  await saveGarments([g]);
  return g;
}

/**
 * "See it on me": keep the product, say exactly what it costs, then try it on with the normal
 * path (the server checks the picture and the result). Nothing is spent without a yes.
 */
export async function seeItOnMe(p: Product, confirm: (q: string) => Promise<boolean>) {
  const { tryonsLeft, tryonOffMessage, wearOutfit } = await import("../app/outfit");
  const { localResetTime } = await import("../reset");
  const off = tryonOffMessage();
  if (off) {
    await keepProduct(p);
    return { ok: false, message: `${off} It is kept under "Not owned: trying" so you can try it later.` };
  }
  const left = tryonsLeft();
  if (left === 0) {
    const d = new Date();
    const reset = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
    return { ok: false, message: `No try-ons are left today. They reset at ${localResetTime(reset)}. It is kept under "Not owned: trying" so you can try it then.` };
  }
  const g = await keepProduct(p);
  const set = p.pieces > 1 ? `This is a ${p.pieces}-piece set shown in one picture, so it is tried on as one outfit. ` : "";
  const ok = await confirm(`${set}Uses 1 try-on${left === null ? "" : `, you have ${left} left today`}. Try the ${g.name} on you?`);
  if (!ok) return { ok: false, message: `Kept under "Not owned: trying" without trying it on.` };
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("app:goto", { detail: 3 }));
  return wearOutfit([g.id], { reason: `Trying ${p.title} from ${p.shop}` });
}
