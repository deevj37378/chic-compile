/**
 * The visitor's own photos. The original stays on this device; an upright,
 * metadata-free copy is what gets checked and sent for try-on.
 */
import { localiseReset } from "@/lib/reset";
import { all, del, getMeta, put, setMeta } from "./closet/db";
import { PhotoError, sniff } from "./closet/image";
import type { Person, PersonCheck } from "./model";
import { canvasBlob, canvasOf, dataUrl, sha256 } from "./tryon/client";

export const SAMPLE_URL = "/samples/sample-person.jpg";
export const SAMPLE_LABEL = "Sample model (AI-generated)";
const MAX_SIDE = 1600;

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

/** Decode with EXIF rotation applied, scale to 1600 px, re-encode: drops GPS and all other metadata. */
export async function preparePhoto(file: Blob, name = "photo"): Promise<{ prepared: Blob; width: number; height: number }> {
  const kind = await sniff(file);
  if (kind === "unknown" || kind === "gif") throw new PhotoError(`“${name}” is not a photo. Use a JPEG, PNG or WebP image.`);
  if (file.size > 40 * 1024 * 1024) throw new PhotoError(`“${name}” is larger than 40 MB.`);
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new PhotoError(kind === "heic" ? `“${name}” is a HEIC photo, which this browser cannot open. Share it as JPEG instead.` : `“${name}” could not be opened.`);
  }
  if (Math.min(bmp.width, bmp.height) < 400) throw new PhotoError(`This photo is only ${bmp.width}×${bmp.height}. Use one at least 400 pixels wide, so your face and clothes are clear.`);
  if (bmp.height < bmp.width * 1.05) throw new PhotoError("This photo is wider than it is tall. Use a portrait photo that shows you standing, head to feet.");
  const s = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = canvasOf(Math.round(bmp.width * s), Math.round(bmp.height * s));
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return { prepared: await canvasBlob(c, "image/jpeg", 0.92), width: c.width, height: c.height };
}

export async function checkPhoto(prepared: Blob, signal?: AbortSignal): Promise<PersonCheck & { blocking: boolean }> {
  let r: Response;
  try {
    r = await fetch("/api/check/person", { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ image: await dataUrl(prepared, 1024, 0.88), consent: true }) });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new Error("Could not reach the server to check the photo. Check your connection and try again.");
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(localiseReset(j.error ?? "The photo check did not run. Try again.", j.resetAt));
  return { ok: j.ok, blocking: j.blocking, issues: j.issues ?? [], passed: j.passed ?? [], adult: j.adult, at: Date.now() };
}

export async function makePerson(original: Blob, opts: { sample?: boolean; label?: string; name?: string }): Promise<Person> {
  const { prepared, width, height } = await preparePhoto(original, opts.name);
  return {
    id: uid(),
    label: opts.label ?? "My photo",
    sample: !!opts.sample,
    original,
    prepared,
    width,
    height,
    hash: await sha256(prepared),
    consentAt: Date.now(),
    createdAt: Date.now(),
  };
}

export async function loadSample(): Promise<Blob> {
  const r = await fetch(SAMPLE_URL);
  if (!r.ok) throw new Error("The sample photo could not be loaded.");
  return r.blob();
}

export const listPeople = async () => (await all<Person>("people")).sort((a, b) => a.createdAt - b.createdAt);
export const savePerson = (p: Person) => put("people", p);
export async function deletePerson(id: string) {
  await del("people", id);
  if ((await getMeta<string>("currentPerson")) === id) await setMeta("currentPerson", null);
}
export const currentPersonId = () => getMeta<string | null>("currentPerson");
export const setCurrentPerson = (id: string | null) => setMeta("currentPerson", id);
