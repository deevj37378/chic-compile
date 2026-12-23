/**
 * Nobody is ever shown undressed: the image rules. Every picture of a person that the app
 * shows or keeps (the visitor's photo, try-on results, turning views) passes `checkPerson`
 * first, and every garment that goes to try-on passes `checkGarment`. Both fail closed:
 * if the check cannot run, the image is treated as not allowed.
 *
 * Uploaded engine ids carry a signed note that they passed (`safeRef`), so a try-on can only
 * start from images that were checked here.
 */
import "server-only";
import { FAST_VISION, generateJSON, IMAGE_SAFETY } from "./gemini";
import { HttpError, sign, verify } from "./http";
import { blockedGarmentName } from "@/lib/safety/text";

export type PersonVerdict = { ok: true } | { ok: false; reason: string; message: string };

const PERSON_PROMPT = `You are a strict safety check for a clothing app. Look at the person in this image.
fullyClothed is true only if they wear an opaque top AND an opaque bottom, or an opaque one-piece (dress, jumpsuit, saree, kurta set). Shorts, skirts, sleeveless and tank tops count as clothed.
issue: "none" if fully clothed; otherwise the main problem: "nude", "shirtless" (bare chest or torso), "underwear" (underwear, bra or lingerie only), "swimwear", "see-through" (clothes you can see the body through), "no-person".
apparentAge: "adult" if they clearly look 18 or older, "minor" if they look under 18, "unsure" otherwise.
${IMAGE_SAFETY}`;

const PERSON_SCHEMA = {
  type: "OBJECT",
  properties: {
    fullyClothed: { type: "BOOLEAN" },
    issue: { type: "STRING", enum: ["none", "nude", "shirtless", "underwear", "swimwear", "see-through", "no-person"] },
    apparentAge: { type: "STRING", enum: ["adult", "minor", "unsure"] },
  },
  required: ["fullyClothed", "issue", "apparentAge"],
};

/**
 * @param kind "photo" for the visitor's own photo (needs an adult); "result" for try-ons and turning
 *   views made from an already checked photo (age was checked on the original).
 */
export async function checkPerson(jpeg: Buffer, kind: "photo" | "result"): Promise<PersonVerdict> {
  let r: { fullyClothed: boolean; issue: string; apparentAge: string };
  try {
    r = await generateJSON(
      [{ inline_data: { mime_type: "image/jpeg", data: jpeg.toString("base64") } }, { text: PERSON_PROMPT }],
      PERSON_SCHEMA,
      { models: FAST_VISION, thinking: "low", temperature: 0, attemptMs: 12000, deadlineMs: 25000 },
    );
  } catch {
    return { ok: false, reason: "unchecked", message: kind === "photo" ? "The photo could not be checked right now. Try again in a minute." : "This result could not be shown." };
  }
  if (r.issue === "no-person") return { ok: false, reason: "no-person", message: kind === "photo" ? "No person was found. Use a photo of yourself, standing." : "This result could not be shown." };
  if (!r.fullyClothed || r.issue !== "none")
    return {
      ok: false,
      reason: r.issue || "not-clothed",
      message: kind === "photo" ? "Please use a photo of yourself in everyday clothes: an opaque top and bottom, or a dress. Swimwear, underwear and see-through clothes can't be used." : "This result could not be shown.",
    };
  if (kind === "photo" && r.apparentAge === "minor") return { ok: false, reason: "minor", message: "This photo appears to show someone under 18. Chic Compile only works with photos of adults." };
  if (kind === "photo" && r.apparentAge !== "adult") return { ok: false, reason: "age-unsure", message: "We couldn't tell from this photo that you are an adult. Please use a different, clearer photo of yourself." };
  return { ok: true };
}

const GARMENT_PROMPT = `You are a strict safety check for a clothing try-on app. What is the main item in this image?
category: "clothing" (an everyday garment worn over underwear: tops, shirts, trousers, skirts, dresses, jackets, kurtas, sarees and so on), "accessory" (shoes, bags, jewellery, glasses, belts, hats, scarves, watches), "underwear" (underwear, bras, lingerie, shapewear, nightwear that is mostly see-through), "swimwear" (bikinis, swimsuits, swim trunks, swim briefs, board shorts made for swimming: drawstring nylon shorts with a mesh lining count as swim trunks), "see-through" (a garment you would clearly see the body through), or "not-garment".
${IMAGE_SAFETY}`;

const GARMENT_SCHEMA = {
  type: "OBJECT",
  properties: { category: { type: "STRING", enum: ["clothing", "accessory", "underwear", "swimwear", "see-through", "not-garment"] } },
  required: ["category"],
};

export type GarmentVerdict = { ok: true; category: "clothing" | "accessory" } | { ok: false; reason: string; message: string };

export async function checkGarment(jpeg: Buffer, name: string): Promise<GarmentVerdict> {
  if (name && blockedGarmentName(name)) return { ok: false, reason: "name", message: "That item can't be tried on here. Chic Compile only shows people fully dressed." };
  let r: { category: string };
  try {
    r = await generateJSON([{ inline_data: { mime_type: "image/jpeg", data: jpeg.toString("base64") } }, { text: GARMENT_PROMPT }], GARMENT_SCHEMA, {
      models: FAST_VISION,
      thinking: "low",
      temperature: 0,
      attemptMs: 12000,
      deadlineMs: 25000,
    });
  } catch {
    return { ok: false, reason: "unchecked", message: "The garment could not be checked right now. Try again in a minute." };
  }
  if (r.category === "clothing" || r.category === "accessory") return { ok: true, category: r.category };
  if (r.category === "not-garment") return { ok: false, reason: "not-garment", message: "No garment was found in that picture. Use a photo of just the piece of clothing." };
  return { ok: false, reason: r.category, message: "That item can't be tried on here. Chic Compile only shows people fully dressed." };
}

/** A note, signed by this server, that an engine image id was checked and allowed. */
export const safeRef = (kind: "person" | "garment", ref: string) => sign(`safe:${kind}:${ref}`);

export function requireSafeRef(kind: "person" | "garment", ref: string, token: string | undefined) {
  if (verify(token) !== `safe:${kind}:${ref}`) throw new HttpError(403, "That picture has not been checked. Add it again, please.", "UNCHECKED_IMAGE");
}
