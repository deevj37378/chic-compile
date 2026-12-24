/** Real products from the listed shops' public feeds, for something the visitor does not own. */
import { errorResponse, json, sameOrigin, visitor } from "@/lib/server/http";
import { spend } from "@/lib/server/limits";
import { findProducts, genderIn, shopsFor, SHOPS } from "@/lib/shops/catalog";
import { shopProducts } from "@/lib/server/shops/feeds";
import type { ShopQuery } from "@/lib/shops/types";
import { checkText } from "@/lib/safety/text";

export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const v = visitor(request);
    const b = (await request.json().catch(() => ({}))) as ShopQuery;
    const q: ShopQuery = {
      q: String(b.q ?? "").slice(0, 120),
      type: b.type ? String(b.type).slice(0, 40) : undefined,
      colour: b.colour ? String(b.colour).slice(0, 30) : undefined,
      formality: b.formality ? String(b.formality).slice(0, 20) : undefined,
      gender: b.gender === "men" || b.gender === "women" ? b.gender : (genderIn(String(b.q ?? "")) ?? "any"),
      size: b.size ? String(b.size).slice(0, 10) : undefined,
      maxPrice: Number(b.maxPrice) > 0 ? Number(b.maxPrice) : undefined,
    };
    if (checkText(`${q.q} ${q.type ?? ""}`).blocked) return json({ products: [], refused: true });
    await spend("model", v);
    const first = shopsFor(q);
    const t0 = Date.now();
    const lists = await Promise.allSettled(first.map((s) => shopProducts(s)));
    const failed = first.filter((_, i) => lists[i].status === "rejected").map((s) => s.name);
    const all = lists.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    let found = findProducts(all, q);
    let searched = first.length;
    // nothing exact in the obvious shops: look in the others too
    if (found.kind !== "exact" || found.products.length < 3) {
      const rest = SHOPS.filter((s) => !first.includes(s));
      const more = await Promise.allSettled(rest.map((s) => shopProducts(s)));
      failed.push(...rest.filter((_, i) => more[i].status === "rejected").map((s) => s.name));
      found = findProducts([...all, ...more.flatMap((r) => (r.status === "fulfilled" ? r.value : []))], q);
      searched = SHOPS.length;
    }
    return json({ ...found, shopsSearched: searched, unavailable: failed, ms: Date.now() - t0 }, 200, v.setCookie ? { "set-cookie": v.setCookie } : {});
  } catch (e) {
    return errorResponse(e);
  }
}
