import { blockedGarmentName } from "@/lib/safety/text";
import { FAST_VISION, GeminiError, generateJSON, hasGeminiKey, IMAGE_SAFETY } from "@/lib/server/gemini";
import { errorResponse, json, sameOrigin, visitor } from "@/lib/server/http";
import { spend } from "@/lib/server/limits";
import { FORMALITY, GARMENT_TYPES, SEASONS, normaliseType, toHex, type DetectedItem } from "@/lib/closet/types";

export const maxDuration = 60;

const MAX_BODY = 4 * 1024 * 1024; // Vercel's request limit is 4.5 MB

const PROMPT = `You are tagging a photo for someone's wardrobe app.
Find every separate garment, pair of shoes, bag or accessory that a person could own and wear.
Ignore people's skin and faces, hangers, furniture, books, packaging and anything that is not clothing.
If the same kind of item appears several times (a rack of similar shirts), list each one you can clearly separate, up to 12.
For each item give:
- box_2d: [ymin, xmin, ymax, xmax] normalised to 0-1000, tight around the item
- name: short and specific, like "Striped crew-neck tee" or "Rust silk kurta"
- type: one of ${GARMENT_TYPES.join(", ")}
- colour: plain words a person would use; colourHex: the main colour as #rrggbb
- pattern, formality (${FORMALITY.join(", ")}), season (${SEASONS.join(", ")})
- fabric if you can see it (cotton, denim, wool, silk, linen, knit, leather, synthetic), else ""
- warmth from 1 (very light, for heat) to 5 (heavy, for cold)
- visibility: how usable a crop of this box would be as a photo of just this item:
  "clear" = the whole item is visible and mostly on its own;
  "partial" = part of it is hidden, folded, cut off by the photo edge or covered by another item;
  "crowded" = it hangs or lies among other clothes so a crop would also show neighbours or a hanger in front of it.
- issue: when visibility is not "clear", say in a few words what is wrong ("only the sleeve shows", "other shirts overlap it")
- worn: true if a person in the photo is wearing or holding it
- restricted: true for underwear, bras, lingerie, swimwear (including swim trunks and board shorts made for swimming) and see-through garments (they are never added), else false
If there is no clothing, return an empty list.
${IMAGE_SAFETY}`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          box_2d: { type: "ARRAY", items: { type: "INTEGER" } },
          name: { type: "STRING" },
          type: { type: "STRING", enum: [...GARMENT_TYPES] },
          colour: { type: "STRING" },
          colourHex: { type: "STRING" },
          pattern: { type: "STRING" },
          formality: { type: "STRING", enum: [...FORMALITY] },
          season: { type: "STRING", enum: [...SEASONS] },
          fabric: { type: "STRING" },
          warmth: { type: "INTEGER" },
          visibility: { type: "STRING", enum: ["clear", "partial", "crowded"] },
          issue: { type: "STRING" },
          restricted: { type: "BOOLEAN" },
          worn: { type: "BOOLEAN" },
        },
        required: ["box_2d", "name", "type", "colour", "colourHex", "pattern", "formality", "season", "visibility"],
      },
    },
  },
  required: ["items"],
};

type Raw = { box_2d?: number[]; name?: string; type?: string; colour?: string; colourHex?: string; pattern?: string; formality?: string; season?: string; fabric?: string; warmth?: number; visibility?: string; issue?: string; restricted?: boolean; worn?: boolean };

/** Nobody is ever shown undressed: underwear, swimwear and see-through items are not added. */
const isRestricted = (r: Raw) => r.restricted === true || blockedGarmentName(`${r.name ?? ""} ${r.type ?? ""}`);

function clean(items: Raw[]): DetectedItem[] {
  const out: DetectedItem[] = [];
  for (const r of items.slice(0, 20)) {
    if (isRestricted(r)) continue;
    const b = (r.box_2d ?? []).map((v) => Math.min(1000, Math.max(0, Math.round(Number(v) || 0))));
    if (b.length !== 4) continue;
    const [y0, x0, y1, x1] = b;
    if (y1 <= y0 || x1 <= x0 || (y1 - y0) * (x1 - x0) < 600) continue; // under 0.06% of the photo
    out.push({
      box: [y0, x0, y1, x1],
      name: String(r.name ?? "Garment").slice(0, 60),
      type: normaliseType(String(r.type ?? "other")),
      colour: String(r.colour ?? "").slice(0, 40),
      colourHex: toHex(r.colourHex) ?? "", // empty: measured from the cutout in the browser
      pattern: String(r.pattern ?? "").slice(0, 30),
      formality: (FORMALITY as readonly string[]).includes(String(r.formality)) ? (r.formality as DetectedItem["formality"]) : "casual",
      season: (SEASONS as readonly string[]).includes(String(r.season)) ? (r.season as DetectedItem["season"]) : "all-season",
      fabric: String(r.fabric ?? "").slice(0, 30),
      warmth: Math.min(5, Math.max(1, Math.round(Number(r.warmth) || 3))),
      visibility: r.visibility === "partial" || r.visibility === "crowded" ? r.visibility : "clear",
      issue: String(r.issue ?? "").slice(0, 80),
      worn: r.worn === true,
    });
  }
  return out;
}


export async function POST(request: Request) {
  if (!hasGeminiKey()) return json({ error: "Automatic tagging is not set up on this server. You can still add clothes and tag them yourself.", code: "no-key" }, 503);
  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > MAX_BODY) return json({ error: "That photo is too large to send. Try a smaller one." }, 413);
  const v = visitor(request);
  try {
    sameOrigin(request);
    await spend("detect", v);
  } catch (e) {
    return errorResponse(e);
  }

  let body: { image?: string; consent?: boolean };
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: "That photo is too large to send. Try a smaller one." }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: "Bad request" }, 400);
  }
  if (body.consent !== true) return json({ error: "Please agree to send photos to Google for tagging first." }, 403);
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(body.image ?? "");
  if (!m) return json({ error: "Send a JPEG, PNG or WebP photo." }, 415);

  try {
    const t0 = Date.now();
    const r = await generateJSON<{ items?: Raw[] }>([{ inline_data: { mime_type: m[1], data: m[2] } }, { text: PROMPT }], SCHEMA, { thinking: "low", models: FAST_VISION, attemptMs: 20000 });
    const raw = r.items ?? [];
    return json({ items: clean(raw), refused: raw.filter(isRestricted).length, ms: Date.now() - t0 }, 200, v.setCookie ? { "set-cookie": v.setCookie } : {});
  } catch (e) {
    const status = e instanceof GeminiError ? e.status : 502;
    return json({ error: e instanceof Error ? e.message : "Tagging failed", code: e instanceof GeminiError ? e.code : undefined }, status);
  }
}
