/**
 * Turning a shop's public Shopify product feed into products the stylist can show, and searching
 * them. Pure functions (no network): the server fetches and caches feeds (lib/server/shops).
 *
 * Removed always: children's items, underwear, swimwear, see-through pieces, anything out of
 * stock, and anything that is not clothing, shoes or an accessory (home goods, gift cards).
 */
import { blockedGarmentName } from "../safety/text";
import { isAccessory, normaliseType, type GarmentType } from "../closet/types";
import type { Product, ShopQuery } from "./types";

export interface Shop {
  host: string;
  name: string;
  /** who the shop dresses, when a product does not say */
  gender: "men" | "women" | "any";
  /** seconds between requests (robots.txt crawl-delay, at least 3) */
  delay: number;
  /** what it is good for, to fetch only relevant shops first */
  focus: ("western" | "formal" | "indian" | "shoes" | "casual")[];
}

/**
 * Checked on 24 Dec 2026: robots.txt allows /products.json, and the terms of service have no
 * clause against automated access. Shops whose terms objected were dropped (Libas, Fabindia,
 * Red Tape, House of Masaba, Campus Sutra, Powerlook, Chumbak, The Pant Project, Style Union).
 */
export const SHOPS: Shop[] = [
  { host: "www.thehouseofrare.com", name: "Rare Rabbit", gender: "men", delay: 3, focus: ["formal", "western", "casual"] },
  { host: "rareism.com", name: "Rareism", gender: "women", delay: 3, focus: ["western", "formal"] },
  { host: "www.snitch.co.in", name: "Snitch", gender: "men", delay: 3, focus: ["casual", "western"] },
  { host: "www.bonkerscorner.com", name: "Bonkers Corner", gender: "any", delay: 10, focus: ["casual", "western"] },
  { host: "www.nicobar.com", name: "Nicobar", gender: "any", delay: 3, focus: ["western", "indian"] },
  { host: "www.thelabellife.com", name: "The Label Life", gender: "women", delay: 3, focus: ["western", "formal"] },
  { host: "www.kazo.com", name: "Kazo", gender: "women", delay: 3, focus: ["western", "formal"] },
  { host: "www.saltattire.com", name: "Salt Attire", gender: "women", delay: 3, focus: ["western", "casual"] },
  { host: "www.andamen.com", name: "Andamen", gender: "men", delay: 3, focus: ["formal"] },
  { host: "www.thebearhouse.com", name: "The Bear House", gender: "men", delay: 3, focus: ["casual", "formal"] },
  { host: "www.suta.in", name: "Suta", gender: "women", delay: 3, focus: ["indian"] },
  { host: "www.okhai.org", name: "Okhai", gender: "women", delay: 3, focus: ["indian"] },
  { host: "www.mochishoes.com", name: "Mochi", gender: "any", delay: 3, focus: ["shoes"] },
  { host: "www.neemans.com", name: "Neeman's", gender: "any", delay: 10, focus: ["shoes"] },
];

export const SHOP_HOSTS = new Set(SHOPS.map((s) => s.host));

/** Shopify feed product (only the fields used). */
export interface FeedProduct {
  id: number;
  title: string;
  handle: string;
  product_type?: string;
  tags?: string[] | string;
  options?: { name: string; values: string[] }[];
  variants?: { title?: string; price?: string; available?: boolean; option1?: string | null; option2?: string | null; option3?: string | null }[];
  images?: { src: string }[];
}

const KIDS = /\b(kids?|boys?|girls?|baby|babies|infants?|toddlers?|junior|children|child)\b/i;
const NOT_WEAR = /\b(gift ?card|cushion|candle|mug|plate|bowl|vase|bedsheet|bed ?cover|duvet|quilt|towel|napkin|table ?runner|curtain|rug|lamp|diffuser|fragrance|perfume|soap|notebook|planner|sticker|poster|frame|tray|coaster|insurance|shipping|e-?gift|voucher|sample)\b/i;
const UNDER = /\b(brief|boxer|trunks?|innerwear|lingerie|bra|bralette|panty|panties|thong|shapewear|camisole|vest ?inner|loungewear ?bottom|swim\w*|bikini|nightie|night ?suit)\b/i;
const MEN = /\b(men|mens|men's|male|him|gents)\b/i;
const WOMEN = /\b(women|womens|women's|female|her|ladies)\b/i;

const TYPE_WORDS: [RegExp, GarmentType][] = [
  [/\b(tuxedo|suit|blazer|waistcoat|nehru jacket|bandhgala)\b/i, "jacket"],
  [/\b(shacket|overshirt|jacket|bomber|gilet)\b/i, "jacket"],
  [/\b(coat|trench|overcoat|parka)\b/i, "coat"],
  [/\b(kurta set|kurta|kurti|tunic)\b/i, "kurta"],
  [/\b(saree|sari)\b/i, "saree"],
  [/\b(lehenga)\b/i, "lehenga"],
  [/\b(dupatta|stole)\b/i, "dupatta"],
  [/\b(dress|gown|jumpsuit|playsuit|co-?ord set)\b/i, "dress"],
  [/\b(jeans|denims?)\b/i, "jeans"],
  [/\b(shorts)\b/i, "shorts"],
  [/\b(skirt|skort)\b/i, "skirt"],
  [/\b(trousers?|pants?|chinos?|joggers?|cargos?|track ?pants?|palazzos?|culottes)\b/i, "trousers"],
  [/\b(sweater|cardigan|pullover|sweatshirt|hoodie|jumper)\b/i, "sweater"],
  [/\b(t-?shirt|tee|polo)\b/i, "tshirt"],
  [/\b(shirt)\b/i, "shirt"],
  [/\b(top|blouse|crop|tank|corset|bodysuit)\b/i, "top"],
  [/\b(sneakers?|shoes?|loafers?|boots?|sandals?|heels?|flats?|mules?|slides?|derbys?|oxfords?|brogues?|juttis?|kolhapuris?|slip-ons?|floaters?|clogs?)\b/i, "shoes"],
  [/\b(bag|tote|clutch|backpack|sling|wallet|pouch)\b/i, "bag"],
  [/\b(belt)\b/i, "belt"],
  [/\b(watch)\b/i, "watch"],
  [/\b(earrings?|necklace|bracelet|bangles?|rings?|jhumkas?|pendant|chain|anklet)\b/i, "jewellery"],
  [/\b(sunglasses|shades)\b/i, "sunglasses"],
  [/\b(cap|hat|beanie)\b/i, "hat"],
  [/\b(scarf|muffler|shawl)\b/i, "scarf"],
  [/\b(tie|bow ?tie)\b/i, "tie"],
];

export function typeOf(productType: string, title: string): GarmentType {
  for (const src of [productType, title]) {
    for (const [re, t] of TYPE_WORDS) if (re.test(src)) return t;
  }
  return normaliseType(productType);
}

function formalityOf(text: string, type: GarmentType): Product["formality"] {
  if (/\b(wedding|festive|ethnic|sangeet|mehendi|diwali|silk|zari|embroidered|lehenga|sherwani|bandhgala)\b/i.test(text) || type === "lehenga") return "festive";
  if (/\b(tuxedo|suit|blazer|formal|office|work ?wear|oxford|derby|brogue|trouser|waistcoat)\b/i.test(text)) return "formal";
  if (/\b(smart|linen|chino|polo|loafer|shirt)\b/i.test(text)) return "smart-casual";
  return "casual";
}

const tagsOf = (t: FeedProduct["tags"]) => (Array.isArray(t) ? t : String(t ?? "").split(",")).map((x) => x.trim().toLowerCase()).filter(Boolean);

/** One feed product → a Product, or null when it must not be shown. */
export function normalise(p: FeedProduct, shop: Shop): Product | null {
  const title = String(p.title ?? "").trim();
  const pt = String(p.product_type ?? "");
  const tags = tagsOf(p.tags);
  const text = `${title} ${pt} ${tags.join(" ")}`;
  if (!title || KIDS.test(text) || NOT_WEAR.test(`${title} ${pt}`)) return null;
  if (UNDER.test(`${title} ${pt}`) || blockedGarmentName(`${title} ${pt}`)) return null;
  const variants = (p.variants ?? []).filter((v) => v.available);
  if (!variants.length) return null;
  const type = typeOf(pt, title);
  if (type === "other") return null;
  const images = (p.images ?? []).map((i) => i.src).filter((s) => /^https:\/\//.test(s)).slice(0, 6);
  if (!images.length) return null;
  const price = Math.min(...variants.map((v) => Number(v.price)).filter((n) => Number.isFinite(n) && n > 0));
  if (!Number.isFinite(price)) return null;
  const opt = (name: RegExp) => (p.options ?? []).findIndex((o) => name.test(o.name));
  const si = opt(/size/i),
    ci = opt(/colou?r/i);
  const val = (v: (typeof variants)[number], i: number) => (i === 0 ? v.option1 : i === 1 ? v.option2 : v.option3) ?? "";
  const sizes = si >= 0 ? [...new Set(variants.map((v) => val(v, si)).filter(Boolean) as string[])] : [];
  const colours = ci >= 0 ? [...new Set((p.options ?? [])[ci].values)] : [];
  const men = MEN.test(text) || tags.includes("male"),
    women = WOMEN.test(text) || tags.includes("female");
  const gender: Product["gender"] = men && !women ? "men" : women && !men ? "women" : shop.gender;
  const pieces = /\b3[- ]?piece|three[- ]piece\b/i.test(title) ? 3 : /\b2[- ]?piece|two[- ]piece|suit\b|tuxedo|co-?ord|kurta set\b/i.test(title) ? 2 : 1;
  return {
    id: `${shop.host}:${p.id}`,
    shop: shop.name,
    shopHost: shop.host,
    title,
    url: `https://${shop.host}/products/${encodeURIComponent(p.handle)}`,
    price: Math.round(price),
    currency: "INR",
    type,
    gender,
    colours,
    sizes,
    inStock: true,
    images,
    formality: formalityOf(text, type),
    pieces,
  };
}

const COLOURS = ["black", "white", "ivory", "cream", "beige", "tan", "brown", "camel", "grey", "gray", "charcoal", "navy", "blue", "teal", "green", "olive", "sage", "yellow", "mustard", "orange", "rust", "red", "maroon", "wine", "burgundy", "pink", "peach", "purple", "lavender", "lilac", "gold", "silver"];
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1);

/** Specific garments: when asked for one, only titles that name it (or a close equivalent) count. */
const NOUNS: [RegExp, RegExp][] = [
  [/\b(tux|tuxedo)s?\b/i, /\b(tux|tuxedo|dinner jacket)s?\b/i],
  [/\bsuits?\b/i, /\b(suit|tuxedo)s?\b/i],
  [/\bblazers?\b/i, /\b(blazer|suit jacket)s?\b/i],
  [/\bbombers?\b/i, /\bbombers?\b/i],
  [/\bsherwani\b/i, /\bsherwani\b/i],
  [/\bbandhgala\b/i, /\b(bandhgala|jodhpuri)\b/i],
  [/\bnehru jacket\b/i, /\bnehru\b/i],
  [/\bwaistcoat\b/i, /\b(waistcoat|vest)\b/i],
  [/\blehenga\b/i, /\blehenga\b/i],
  [/\banarkali\b/i, /\banarkali\b/i],
  [/\bjumpsuit\b/i, /\bjumpsuit\b/i],
  [/\b(trench)\b/i, /\btrench\b/i],
  [/\bloafers?\b/i, /\bloafers?\b/i],
  [/\bjuttis?\b/i, /\b(jutti|mojari)s?\b/i],
];

/** The specific garment a request names, if any (e.g. "tuxedo"), with the title test for it. */
export function namedGarment(text: string) {
  for (const [ask, title] of NOUNS) {
    const m = text.match(ask);
    if (m) return { word: m[0].toLowerCase(), title };
  }
  return null;
}

/** Rank products for a request. Everything returned is real and in stock. */
export function searchProducts(all: Product[], q: ShopQuery): Product[] {
  const named = namedGarment(`${q.q ?? ""} ${q.type ?? ""}`);
  if (named) all = all.filter((p) => named.title.test(p.title));
  const want = q.type ? typeOf(q.type, q.type) : q.q ? typeOf("", q.q) : null;
  const colour = (q.colour ?? COLOURS.find((c) => q.q?.toLowerCase().includes(c)) ?? "").toLowerCase();
  const qw = words(q.q ?? "").filter((w) => !["a", "an", "the", "for", "me", "on", "in", "with", "and", "how", "would", "look", "show", "find", "buy"].includes(w));
  const formality = q.formality ?? (/\b(tux|tuxedo|suit|formal|office|interview)\b/i.test(q.q ?? "") ? "formal" : /\b(wedding|festive|sangeet|diwali)\b/i.test(q.q ?? "") ? "festive" : undefined);
  const scored = all
    .filter((p) => p.inStock)
    .filter((p) => !q.gender || q.gender === "any" || p.gender === "any" || p.gender === q.gender)
    .filter((p) => !q.maxPrice || p.price <= q.maxPrice)
    .filter((p) => !q.size || !p.sizes.length || p.sizes.some((s) => s.toLowerCase() === q.size!.toLowerCase()))
    .map((p) => {
      const t = p.title.toLowerCase();
      let s = 0;
      if (want && want !== "other") s += p.type === want ? 6 : isAccessory(want) === isAccessory(p.type) ? 0 : -6;
      if (want && want !== "other" && p.type !== want) s -= 4;
      for (const w of qw) if (t.includes(w)) s += 2;
      if (/\b(tux|tuxedo)\b/i.test(q.q ?? "") && /\b(tux|tuxedo|suit)\b/i.test(t)) s += 5;
      if (colour) s += t.includes(colour) || p.colours.some((c) => c.toLowerCase().includes(colour)) ? 3 : -1;
      if (formality) s += p.formality === formality ? 2 : 0;
      return { p, s };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.p.price - b.p.price);
  // no more than two from one shop, so the list is varied
  const out: Product[] = [];
  const perShop = new Map<string, number>();
  for (const { p } of scored) {
    const n = perShop.get(p.shopHost) ?? 0;
    if (n >= 2) continue;
    perShop.set(p.shopHost, n + 1);
    out.push(p);
    if (out.length >= Math.min(6, q.limit ?? 6)) break;
  }
  return out;
}

/** Which shops to fetch first for a request (all others are fetched in the background). */
export function shopsFor(q: ShopQuery): Shop[] {
  const text = `${q.q ?? ""} ${q.type ?? ""} ${q.formality ?? ""}`.toLowerCase();
  const focus: Shop["focus"][number][] = [];
  if (/\b(shoe|sneaker|loafer|boot|sandal|heel|jutti)/.test(text)) focus.push("shoes");
  if (/\b(kurta|saree|sari|lehenga|dupatta|ethnic|festive|sangeet|wedding)/.test(text)) focus.push("indian");
  if (/\b(tux|suit|blazer|formal|office|interview|trouser)/.test(text)) focus.push("formal");
  if (!focus.length) focus.push("western", "casual");
  return SHOPS.filter((s) => s.focus.some((f) => focus.includes(f)) && (!q.gender || q.gender === "any" || s.gender === "any" || s.gender === q.gender));
}
