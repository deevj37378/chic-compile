/**
 * Photo -> displayable figure. Used for the sample person now and for users' try-on
 * images later (server-side only).
 *
 *   photo ─ matte (BiRefNet) ─ decontaminate edges ─ trim ─┬─ photo.webp   (front view, sharp)
 *                                                         └─ hard-edged copy ─ TripoSplat ─ clean ─ figure.spz (turned views)
 *
 * Output folder: photo.webp, figure.spz, figure.json
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { decontaminate, hardEdge, matte, toRaw, trimAndMeasure, type CutoutInfo } from "./cutout.ts";
import { clean, meanColour, normalise, parsePly, photoTo3D, straighten, writeSpz } from "./splat.ts";

export interface FigureManifest {
  version: 1;
  id: string;
  aiGenerated: true;
  heightM: number;
  photo: {
    file: string;
    width: number;
    height: number;
    /** subject box inside the image, 0..1 */
    top: number;
    bottom: number;
    centerX: number;
    footX: number;
    meanRGB: number[];
  };
  splat: { file: string; count: number; meanRGB: number[]; removed: { faint: number; fringe: number }; straightenedDeg: { aboutZDeg: number; aboutXDeg: number } } | null;
  /**
   * Largest turn away from the front that still looks good (degrees). Up to `photoTurnDeg`
   * the photo is shown; the splat is only used for figures whose splat passes a visual check
   * at wider angles (set `maxTurnDeg` above `photoTurnDeg` for those).
   */
  maxTurnDeg: number;
  photoTurnDeg: number;
  source: { generator?: string; licence?: string; note?: string };
  createdAt: string;
}

export interface MakeFigureOptions {
  id: string;
  outDir: string;
  heightM?: number;
  /** the input already has a clean transparent background */
  alreadyCutout?: boolean;
  skip3D?: boolean;
  steps?: number;
  seed?: number;
  source?: FigureManifest["source"];
  log?: (msg: string) => void;
  /** keep intermediate files here */
  workDir?: string;
  /** see FigureManifest.maxTurnDeg; raise it only after checking the splat by eye */
  maxTurnDeg?: number;
  /** reuse a raw TripoSplat PLY instead of calling the Space again */
  rawPly?: Buffer;
}

async function meanRGBOfCutout(png: Buffer) {
  const { data } = await toRaw(png);
  const acc = [0, 0, 0];
  let w = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    if (a < 0.9) continue;
    for (let c = 0; c < 3; c++) acc[c] += data[i + c] / 255;
    w++;
  }
  return acc.map((v) => +(v / Math.max(1, w)).toFixed(4));
}

export async function makeFigure(input: Buffer, o: MakeFigureOptions): Promise<FigureManifest> {
  const log = o.log ?? (() => {});
  const heightM = o.heightM ?? 1.66;
  await mkdir(o.outDir, { recursive: true });
  if (o.workDir) await mkdir(o.workDir, { recursive: true });
  const keep = async (name: string, buf: Buffer) => o.workDir && writeFile(path.join(o.workDir, name), buf);

  const meta = await sharp(input).metadata();
  if (!meta.width || !meta.height) throw new Error("Unreadable image");
  log(`input ${meta.width}x${meta.height}`);

  let rgba: Buffer;
  if (o.alreadyCutout && meta.hasAlpha) rgba = input;
  else {
    log("removing background (BiRefNet)…");
    rgba = await matte(input);
  }
  await keep("1-matte.png", rgba);

  const raw = decontaminate(await toRaw(rgba));
  const { png: cut, info } = await trimAndMeasure(raw);
  await keep("2-cutout.png", cut);
  log(`cutout ${info.width}x${info.height}`);

  // front view photo: WebP with alpha, at most 2048 px tall
  const photoH = Math.min(2048, info.height);
  const photo = await sharp(cut).resize({ height: photoH }).webp({ quality: 90, alphaQuality: 100, effort: 6, smartSubsample: true }).toBuffer();
  await writeFile(path.join(o.outDir, "photo.webp"), photo);
  const sc = photoH / info.height;
  const photoW = Math.round(info.width * sc);

  let splat: FigureManifest["splat"] = null;
  if (!o.skip3D) {
    let ply = o.rawPly;
    if (!ply) {
      log("making 3D (TripoSplat, 262,144 gaussians)…");
      const hard = await hardEdge(await toRaw(cut));
      await keep("3-hard-edge.png", hard);
      const r = await photoTo3D(hard, { steps: o.steps ?? 30, seed: o.seed ?? 42 });
      await keep("4-triposplat-input.png", r.prepared);
      await keep("5-raw.ply", r.ply);
      log(r.info);
      ply = r.ply;
    }
    const g0 = parsePly(ply);
    const { g, removed } = clean(g0);
    const straightenedDeg = straighten(g);
    log(`straightened by ${straightenedDeg.aboutZDeg}° / ${straightenedDeg.aboutXDeg}°`);
    normalise(g, heightM);
    const spz = writeSpz(g);
    await writeFile(path.join(o.outDir, "figure.spz"), spz);
    splat = { file: "figure.spz", count: g.n, meanRGB: meanColour(g).map((v) => +v.toFixed(4)), removed, straightenedDeg };
    log(`splat ${g.n} gaussians (removed ${removed.faint} faint, ${removed.fringe} fringe), ${(spz.length / 1e6).toFixed(2)} MB`);
  }

  const manifest: FigureManifest = {
    version: 1,
    id: o.id,
    aiGenerated: true,
    heightM,
    photo: {
      file: "photo.webp",
      width: photoW,
      height: photoH,
      top: +(info.top / info.height).toFixed(5),
      bottom: +(info.bottom / info.height).toFixed(5),
      centerX: +((info.left + info.right) / 2 / info.width).toFixed(5),
      footX: +(info.footX / info.width).toFixed(5),
      meanRGB: await meanRGBOfCutout(cut),
    },
    splat,
    maxTurnDeg: o.maxTurnDeg ?? 22,
    photoTurnDeg: 22,
    source: o.source ?? {},
    createdAt: new Date().toISOString(),
  };
  await writeFile(path.join(o.outDir, "figure.json"), JSON.stringify(manifest, null, 2));
  return manifest;
}

export type { CutoutInfo };
