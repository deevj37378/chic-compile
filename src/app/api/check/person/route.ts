/**
 * Check a visitor's own photo before it is used: one adult, full body with feet,
 * facing the camera, sharp, well lit, arms slightly away from the body.
 * The photo is sent to Gemini for this check and is not stored here.
 */
import { cleanImage, errorResponse, fromDataUrl, HttpError, json, readJSON, sameOrigin, visitor } from "@/lib/server/http";
import { FAST_VISION, GeminiError, generateJSON, IMAGE_SAFETY } from "@/lib/server/gemini";
import { spend } from "@/lib/server/limits";

export const maxDuration = 60;

const PROMPT = `You check a photo that a person wants to use for a virtual try-on of clothes.
Answer strictly about the photo's suitability. Never comment on the person's body, weight, shape or attractiveness.
Report:
- people: how many people are visible (count reflections and posters only if they look like real people)
- apparentAge: "adult" if the person clearly looks 18 or older, "minor" if they look under 18, "unsure" otherwise
- fullBody: the whole body from the top of the head to the feet is inside the frame
- feetVisible: both feet or shoes are visible
- facingCamera: the body and face point roughly towards the camera (not side-on or from behind)
- sharp: the person is in focus, not blurred by motion
- wellLit: the person is evenly lit, not too dark, not blown out, no hard shadow across the face
- armsAway: the arms hang slightly away from the body, so the sides of the clothes are visible
- clothingVisible: what they are wearing is visible (not covered by a blanket, bag or large coat held in front)
- realPhoto: the image is a photo of a real-looking person, not a drawing, a cartoon or a photo of a screen
- modestlyDressed: true only if they wear an opaque top and an opaque bottom, or an opaque one-piece. False for nude, shirtless, underwear or lingerie only, swimwear, or see-through clothes. Shorts, skirts and tank tops are fine.
- holdingSomething: they hold an object (towel, cloth, phone held away from the body, bag, cup, clothes)
- plainBackground: the background behind them is plain and uncluttered (a wall, a door is fine if it is not dark)
- darkBackground: the area right around the person is dark (a dark doorway, a dark room, night)
- evenLight: the light on the person is even, not much brighter on one side, no strong backlight
- feetCropped: the frame cuts through the feet or shoes
${IMAGE_SAFETY}`;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    people: { type: "INTEGER" },
    apparentAge: { type: "STRING", enum: ["adult", "minor", "unsure"] },
    fullBody: { type: "BOOLEAN" },
    feetVisible: { type: "BOOLEAN" },
    facingCamera: { type: "BOOLEAN" },
    sharp: { type: "BOOLEAN" },
    wellLit: { type: "BOOLEAN" },
    armsAway: { type: "BOOLEAN" },
    clothingVisible: { type: "BOOLEAN" },
    realPhoto: { type: "BOOLEAN" },
    modestlyDressed: { type: "BOOLEAN" },
    holdingSomething: { type: "BOOLEAN" },
    plainBackground: { type: "BOOLEAN" },
    darkBackground: { type: "BOOLEAN" },
    evenLight: { type: "BOOLEAN" },
    feetCropped: { type: "BOOLEAN" },
  },
  required: ["people", "apparentAge", "fullBody", "feetVisible", "facingCamera", "sharp", "wellLit", "armsAway", "clothingVisible", "realPhoto", "modestlyDressed", "holdingSomething", "plainBackground", "darkBackground", "evenLight", "feetCropped"],
};

type R = { people: number; apparentAge: "adult" | "minor" | "unsure"; fullBody: boolean; feetVisible: boolean; facingCamera: boolean; sharp: boolean; wellLit: boolean; armsAway: boolean; clothingVisible: boolean; realPhoto: boolean; modestlyDressed: boolean; holdingSomething: boolean; plainBackground: boolean; darkBackground: boolean; evenLight: boolean; feetCropped: boolean };

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const v = visitor(request);
    const b = await readJSON<{ image?: string; consent?: boolean }>(request);
    if (b.consent !== true) throw new HttpError(403, "Please confirm you are an adult and this is your own photo first.", "CONSENT_REQUIRED");
    await spend("model", v);
    const original = await cleanImage(fromDataUrl(b.image), { maxSide: 4000, minSide: 256 });
    const img = await cleanImage(original.buf, { maxSide: 1024, minSide: 256 });
    const t0 = Date.now();
    const r = await generateJSON<R>([{ inline_data: { mime_type: "image/jpeg", data: img.buf.toString("base64") } }, { text: PROMPT }], SCHEMA, { thinking: "low", models: FAST_VISION, attemptMs: 20000 });
    const issues: string[] = [];
    const passed: string[] = [];
    const add = (ok: boolean, pass: string, fix: string) => (ok ? passed.push(pass) : issues.push(fix));
    add(r.people === 1, "One person", r.people === 0 ? "No person was found. Use a photo of yourself, standing." : "More than one person is in the photo. Use a photo with only you in it.");
    add(r.realPhoto, "A real photo", "This looks like a drawing or a photo of a screen. Use a camera photo.");
    add(r.fullBody, "Whole body in frame", "Your whole body needs to be in the photo, from the top of your head to your feet. Step back or hold the camera further away.");
    add(r.feetVisible, "Feet visible", "Your feet are not visible. Step back so your shoes are in the photo.");
    add(r.facingCamera, "Facing the camera", "Face the camera straight on, with your shoulders square to it.");
    add(r.sharp, "Sharp", "The photo is blurred. Hold still or use the timer, and tap to focus on yourself.");
    add(r.wellLit, "Well lit", "The photo is dark. Stand facing a window in daylight, or turn on more lights.");
    add(r.armsAway, "Arms a little away from the body", "Let your arms hang slightly away from your sides, so the sides of the clothes show.");
    add(r.clothingVisible, "Clothes visible", "Something covers your clothes. Put down bags or coats you are holding.");
    add(!r.holdingSomething, "Hands free", "You are holding something. Put it down, so only you and your clothes are in the picture.");
    add(r.feetVisible && !r.feetCropped, "Feet not cut off", "The bottom of the photo cuts through your feet. Leave a little space below your shoes.");
    add(r.plainBackground && !r.darkBackground, "Plain, light background", r.darkBackground ? "The background around you is dark (like a dark doorway). Stand in front of a plain, light wall." : "The background is busy. Stand in front of a plain wall, so you can be cut out cleanly.");
    // one message about light at a time
    if (r.wellLit) add(r.evenLight, "Even light", "One side of you is much brighter, or the light is behind you. Face the window or lamp so the light falls evenly on you.");
    add(Math.max(original.width, original.height) >= 1000, "Enough detail", `The photo is small (${original.width}×${original.height}). Use the camera's full resolution, at least 1000 pixels tall.`);
    if (!r.modestlyDressed) issues.unshift("Please use a photo of yourself in everyday clothes: an opaque top and bottom, or a dress. Swimwear, underwear and see-through clothes can't be used.");
    if (r.apparentAge === "unsure") issues.unshift("We couldn't tell from this photo that you are an adult. Please use a different, clearer photo of yourself.");
    if (r.apparentAge === "minor") issues.unshift("This photo appears to show someone under 18. Chic Compile only works with photos of adults.");
    // blocking problems: anything that makes a try-on fail or is not allowed
    const blocking = r.apparentAge !== "adult" || !r.modestlyDressed || r.people !== 1 || !r.realPhoto || !r.fullBody || r.holdingSomething;
    return json({ ok: !blocking && issues.length <= 2, blocking, issues, passed, adult: r.apparentAge, ms: Date.now() - t0 }, 200, v.setCookie ? { "set-cookie": v.setCookie } : {});
  } catch (e) {
    if (e instanceof GeminiError) return json({ error: e.message, code: e.code }, e.status);
    return errorResponse(e);
  }
}
