/** Records kept in the browser besides garments (see closet/db.ts). */

export interface PersonCheck {
  ok: boolean;
  /** each problem, phrased as what to do: "Step back so your feet are in the photo" */
  issues: string[];
  /** checks that passed, for the visitor's reassurance */
  passed: string[];
  adult: "adult" | "unsure" | "minor";
  at: number;
}

export interface Person {
  id: string;
  label: string;
  /** the AI-generated sample person, not a real visitor */
  sample: boolean;
  /** exactly what the visitor chose (kept only on this device) */
  original: Blob;
  /** upright, metadata-free JPEG, long side up to 1600 px: what is sent for try-on */
  prepared: Blob;
  width: number;
  height: number;
  /** SHA-256 of `prepared` */
  hash: string;
  check?: PersonCheck;
  /** the visitor confirmed they are an adult and this is their own photo */
  consentAt: number;
  createdAt: number;
}

export interface Timings {
  /** from pressing try-on to the first result image on screen */
  firstImageMs?: number;
  /** from pressing try-on to the final checked look */
  totalMs?: number;
  /** engine time for this step (start to result) */
  engineMs?: number;
  uploadMs?: number;
  /** every layer was reused from the cache: no try-on spent, nothing new to time */
  cached?: boolean;
}

export interface TryOnCheck {
  /** 0..100: how closely the result matches the garment and keeps the person */
  score: number;
  pass: boolean;
  /** clearly wrong (wrong garment, person, colour or broken anatomy): worth one automatic retry */
  severe?: boolean;
  person: { face: number; skin: number; hair: number; body: number };
  garment: { type: number; colour: number; pattern: number; length: number; details: number };
  anatomy: number;
  issues: string[];
  model: string;
  ms: number;
}

/** One layer of an outfit: this garment put on the person (or on the previous layer). */
export interface TryOnStep {
  key: string;
  engine: "clothsy" | "fashn";
  /** hash of the person photo for the first layer, else the previous step's key */
  base: string;
  personId: string;
  garmentId: string;
  garmentHash: string;
  /** the result exactly as downloaded (keeps the engine's AI label) */
  image: Blob;
  contentType: string;
  width: number;
  height: number;
  timings: Timings;
  check?: TryOnCheck;
  /** engine image id of this result, so the next layer can start without re-uploading */
  nextRef?: string;
  /** signed by the server: this result passed the safety check */
  nextToken?: string;
  nextRefExpiresAt?: string;
  createdAt: number;
}

export interface Look {
  id: string;
  name: string;
  personId: string;
  /** in the order they were put on */
  garmentIds: string[];
  /** shoes, bags and jewellery: shown beside the figure, not drawn on it */
  extraIds: string[];
  stepKeys: string[];
  favourite: boolean;
  occasion?: string;
  reason?: string;
  createdAt: number;
  /** a 360-turn set made for this look, if any */
  turnKey?: string;
}

export interface DayPlan {
  /** YYYY-MM-DD */
  date: string;
  lookId?: string;
  garmentIds?: string[];
  note?: string;
  worn?: boolean;
}

export interface Memory {
  id: string;
  text: string;
  kind: "like" | "dislike" | "rule" | "fact";
  source: "you" | "stylist";
  createdAt: number;
}

export interface Settings {
  city?: { name: string; country?: string; lat: number; lon: number };
  /** how the visitor likes to dress; asked, never assumed */
  dressStyle?: string;
  lighting?: Lighting;
}

export type Lighting = "daylight" | "evening" | "office";
export const LIGHTING_LABEL: Record<Lighting, string> = { daylight: "Daylight", evening: "Warm evening", office: "Office" };
