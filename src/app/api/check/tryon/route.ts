/**
 * Compare a try-on result with its sources: is it the same person (face, skin tone,
 * hair, body shape) and the right garment (type, colour, pattern, length, logo or
 * details), with no damaged hands or extra limbs? Returns scores 0..100 per item.
 */
import { cleanImage, errorResponse, fromDataUrl, json, readJSON, sameOrigin, visitor } from "@/lib/server/http";
import { FAST_VISION, GeminiError, generateJSON, IMAGE_SAFETY } from "@/lib/server/gemini";
import { spend } from "@/lib/server/limits";
import { expectedLength, judge } from "@/lib/tryon/judge";

export const maxDuration = 60;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    samePerson: { type: "BOOLEAN" },
    face: { type: "INTEGER" },
    skin: { type: "INTEGER" },
    hair: { type: "INTEGER" },
    body: { type: "INTEGER" },
    garmentType: { type: "INTEGER" },
    colour: { type: "INTEGER" },
    pattern: { type: "INTEGER" },
    length: { type: "INTEGER" },
    details: { type: "INTEGER" },
    anatomy: { type: "INTEGER" },
    issues: { type: "ARRAY", items: { type: "STRING" } },
    seenType: { type: "STRING" },
    seenLength: { type: "STRING" },
    legsCoveredBy: { type: "STRING" },
  },
  required: ["seenType", "seenLength", "legsCoveredBy", "samePerson", "face", "skin", "hair", "body", "garmentType", "colour", "pattern", "length", "details", "anatomy", "issues"],
};

type R = { samePerson: boolean } & Record<"face" | "skin" | "hair" | "body" | "garmentType" | "colour" | "pattern" | "length" | "details" | "anatomy", number> & { issues: string[]; seenType?: string; seenLength?: string; legsCoveredBy?: string };

const clamp = (n: unknown) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const v = visitor(request);
    const b = await readJSON<{ person?: string; garment?: string; result?: string; garmentName?: string; garmentType?: string; previous?: string[] }>(request);
    await spend("model", v);
    const [person, garment, result] = await Promise.all([
      cleanImage(fromDataUrl(b.person), { maxSide: 768, minSide: 128 }),
      cleanImage(fromDataUrl(b.garment), { maxSide: 640, minSide: 64 }),
      cleanImage(fromDataUrl(b.result), { maxSide: 1024, minSide: 128 }),
    ]);
    const name = String(b.garmentName ?? "the garment").slice(0, 80);
    const length = expectedLength(String(b.garmentType ?? ""), name);
    const kept = (b.previous ?? []).map((s) => String(s).slice(0, 60)).slice(0, 4);
    const alone = b.garmentType === "dress";
    const prompt = `Image 1 is the original photo of a person. Image 2 is a garment ("${name}"). Image 3 is an AI virtual try-on: the same person wearing that garment.
First decide samePerson: is the person in image 3 the same individual as in image 1? Compare closely, feature by feature: face shape, eyes, eyebrows, nose, lips, jawline, hairline, hair length and parting, skin tone. Two similar-looking people are NOT the same person. Answer false if you are not confident.
First look at image 3 on its own and say what is worn from the waist down or as the main garment: seenType (e.g. "long trousers", "shorts", "knee-length dress", "shirt") and seenLength (e.g. "full length, to the ankle", "above the knee", "short sleeves"). Also say legsCoveredBy: what covers the lower legs, below any dress, top or coat hem, e.g. "trousers", "jeans", "bare legs", "tights", "the dress itself".
Then score image 3 from 0 to 100 on each item (100 = indistinguishable from what it should be):
- face: same face and identity as image 1 (score below 40 if samePerson is false)
- skin: same skin tone as image 1
- hair: same hair as image 1
- body: same body shape, height and pose as image 1 (the clothes may change the silhouette; judge the body)
- garmentType: the garment worn is the same kind as image 2 (shirt, trousers, dress...)
- colour: same colour as image 2
- pattern: same pattern or texture as image 2 (plain counts as a pattern)
- length: same length and cut (sleeve length, hem, rise) as image 2${length ? ` (it should be ${length}; score below 30 if it is clearly longer or shorter)` : ""}
- details: logos, prints, buttons, collar and pockets of image 2 are kept
- anatomy: hands, arms, legs and feet look natural, with no extra or missing limbs or fingers
${kept.length ? `Other garments the person should still be wearing from earlier layers: ${kept.join(", ")}. They replaced the clothes in image 1 on purpose. Mention it as an issue only if one of them is gone or changed.` : ""}
The clothes the person wore in image 1 are expected to be replaced or covered. That is never an issue and never lowers a score.${alone ? " But this dress is worn on its own: trousers, jeans or a skirt still visible under it are a real failure (garmentType and length below 40)." : ""}
List each real problem in "issues" as one short plain sentence about the clothes or the image (never about the person's body or looks). Empty list if there are none.
${IMAGE_SAFETY}`;
    const t0 = Date.now();
    const r = await generateJSON<R>(
      [
        { inline_data: { mime_type: "image/jpeg", data: person.buf.toString("base64") } },
        { inline_data: { mime_type: "image/jpeg", data: garment.buf.toString("base64") } },
        { inline_data: { mime_type: "image/jpeg", data: result.buf.toString("base64") } },
        { text: prompt },
      ],
      SCHEMA,
      { thinking: "low", temperature: 0.1, attemptMs: 15000, models: FAST_VISION },
    );
    const s = {
      person: { face: r.samePerson === false ? Math.min(30, clamp(r.face)) : clamp(r.face), skin: clamp(r.skin), hair: clamp(r.hair), body: clamp(r.body) },
      garment: { type: clamp(r.garmentType), colour: clamp(r.colour), pattern: clamp(r.pattern), length: clamp(r.length), details: clamp(r.details) },
      anatomy: clamp(r.anatomy),
    };
    const seenType = String(r.seenType ?? "").slice(0, 60);
    const seenLength = String(r.seenLength ?? "").slice(0, 60);
    // each part must pass on its own (src/lib/tryon/judge.ts)
    const { score, pass, failed } = judge({ ...s, seenType, seenLength, legsCoveredBy: String(r.legsCoveredBy ?? "").slice(0, 60) }, { name, length, alone });
    const severe = !pass;
    const issues = [...failed, ...(r.issues ?? []).map((x) => String(x).slice(0, 160))].slice(0, 6);
    return json({ score, pass, severe, ...s, seenType, seenLength, issues, ms: Date.now() - t0 }, 200, v.setCookie ? { "set-cookie": v.setCookie } : {});
  } catch (e) {
    if (e instanceof GeminiError) return json({ error: e.message, code: e.code }, e.status);
    return errorResponse(e);
  }
}
