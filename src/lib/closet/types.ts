export const GARMENT_TYPES = [
  "top",
  "tshirt",
  "shirt",
  "sweater",
  "jacket",
  "coat",
  "dress",
  "skirt",
  "trousers",
  "jeans",
  "shorts",
  "kurta",
  "saree",
  "lehenga",
  "dupatta",
  "shoes",
  "bag",
  "accessory",
  "other",
] as const;
export type GarmentType = (typeof GARMENT_TYPES)[number];

export const TYPE_LABEL: Record<GarmentType, string> = {
  top: "Top",
  tshirt: "T-shirt",
  shirt: "Shirt",
  sweater: "Sweater",
  jacket: "Jacket",
  coat: "Coat",
  dress: "Dress",
  skirt: "Skirt",
  trousers: "Trousers",
  jeans: "Jeans",
  shorts: "Shorts",
  kurta: "Kurta",
  saree: "Saree",
  lehenga: "Lehenga",
  dupatta: "Dupatta",
  shoes: "Shoes",
  bag: "Bag",
  accessory: "Accessory",
  other: "Other",
};

export const FORMALITY = ["casual", "smart-casual", "formal", "festive"] as const;
export const SEASONS = ["summer", "winter", "monsoon", "all-season"] as const;

/** What the detector returns for one item (no image yet). */
export interface DetectedItem {
  /** [ymin, xmin, ymax, xmax], 0..1000 */
  box: [number, number, number, number];
  name: string;
  type: GarmentType;
  colour: string;
  colourHex: string;
  pattern: string;
  formality: (typeof FORMALITY)[number];
  season: (typeof SEASONS)[number];
  fabric: string;
  /** 1 (very light) .. 5 (heavy) */
  warmth: number;
  /** how usable the crop is: "clear" crops are ticked by default, others ask for a separate photo */
  visibility: "clear" | "partial" | "crowded";
  issue: string;
}

export const AVAILABILITY = ["available", "laundry", "repair", "unavailable"] as const;
export type Availability = (typeof AVAILABILITY)[number];
export const AVAILABILITY_LABEL: Record<Availability, string> = {
  available: "Available",
  laundry: "In the laundry",
  repair: "Being repaired",
  unavailable: "Not available",
};

/** A garment saved in the browser. */
export interface Garment extends Omit<DetectedItem, "box" | "visibility" | "issue"> {
  id: string;
  /** cut-out image, transparent background (WebP or PNG) */
  image: Blob;
  width: number;
  height: number;
  /** tags came from Gemini (false when added by hand) */
  aiTagged: boolean;
  /** the background was removed automatically (false if the crop was kept as is) */
  cutout: boolean;
  source: { file: string; box: DetectedItem["box"] | null };
  createdAt: number;
  /** optional details the visitor may add */
  brand?: string;
  price?: number;
  currency?: string;
  purchaseDate?: string;
  notes?: string;
  status?: Availability;
  /** ISO dates (YYYY-MM-DD) the visitor said they wore it */
  wears?: string[];
  /** quality of the crop when it was added */
  visibility?: DetectedItem["visibility"];
  /** a "try before you buy" item: not owned yet */
  wishlist?: boolean;
  /** SHA-256 of the image bytes, for caching try-ons */
  hash?: string;
}

export function normaliseType(t: string): GarmentType {
  const s = t.toLowerCase().replace(/[^a-z]/g, "");
  if ((GARMENT_TYPES as readonly string[]).includes(s)) return s as GarmentType;
  if (["tee", "tshirts", "teeshirt"].includes(s)) return "tshirt";
  if (["pants", "trouser", "chinos", "slacks"].includes(s)) return "trousers";
  if (["sneakers", "trainers", "boots", "sandals", "heels", "loafers", "shoe"].includes(s)) return "shoes";
  if (["blouse", "tank", "camisole", "croptop"].includes(s)) return "top";
  if (["hoodie", "cardigan", "jumper", "sweatshirt"].includes(s)) return "sweater";
  if (["blazer"].includes(s)) return "jacket";
  if (["sari"].includes(s)) return "saree";
  if (["handbag", "purse", "backpack", "tote"].includes(s)) return "bag";
  if (["hat", "cap", "scarf", "belt", "jewellery", "jewelry", "watch", "sunglasses"].includes(s)) return "accessory";
  return "other";
}

export const isHex = (s: string) => /^#[0-9a-f]{6}$/i.test(s);

/** Accept "#abc", "abcdef", "#ABCDEF" and return "#abcdef", or null. */
export function toHex(s: unknown): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(s ?? "").trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return "#" + h.toLowerCase();
}
