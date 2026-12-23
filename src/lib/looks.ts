/** Helpers for saved looks: their final image, and a labelled download. */
import { one } from "./closet/db";
import type { Look, TryOnStep } from "./model";
import { canvasBlob, canvasOf, decode } from "./tryon/client";

export async function lookImage(look: Pick<Look, "stepKeys">): Promise<Blob | null> {
  const key = look.stepKeys.at(-1);
  if (!key) return null;
  return (await one<TryOnStep>("tryons", key))?.image ?? null;
}

/** The look as a JPEG with a visible "AI-generated" label, for downloading or sharing. */
export async function labelledImage(look: Look): Promise<Blob | null> {
  const src = await lookImage(look);
  if (!src) return null;
  const bmp = await decode(src);
  const band = Math.round(bmp.height * 0.06);
  const c = canvasOf(bmp.width, bmp.height + band);
  const g = c.getContext("2d")!;
  g.drawImage(bmp, 0, 0);
  g.fillStyle = "#1f1b17";
  g.fillRect(0, bmp.height, c.width, band);
  g.fillStyle = "#f4efe7";
  g.font = `600 ${Math.round(band * 0.36)}px system-ui, sans-serif`;
  g.textBaseline = "middle";
  g.fillText(`AI-generated visualisation · not proof of fit · ${look.name}`.slice(0, 90), band * 0.4, bmp.height + band / 2);
  bmp.close();
  return canvasBlob(c, "image/jpeg", 0.92);
}

export function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
