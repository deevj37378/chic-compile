/**
 * Photo -> 3D Gaussian splat with TripoSplat (MIT) on its free Space, then clean-up:
 * drop near-invisible and dark fringe gaussians, measure the figure, and write compact SPZ.
 *
 * TripoSplat output is about 1 unit tall, centred on the origin and upside down
 * (rotate 180 degrees about the view axis to stand it up).
 */
import { gzipSync } from "node:zlib";
import { callSpace, fetchResult, fileArg } from "./spaces.ts";

export const SPLAT_SPACE = "VAST-AI/TripoSplat";
export const MAX_GAUSSIANS = 262144;

export async function photoTo3D(rgbaPng: Buffer, opts: { seed?: number; steps?: number; guidance?: number } = {}) {
  const data = await callSpace(SPLAT_SPACE, "/generate", {
    image: fileArg(rgbaPng),
    seed: opts.seed ?? 42,
    steps: opts.steps ?? 30,
    guidance_scale: opts.guidance ?? 3.0,
    num_gaussians: MAX_GAUSSIANS,
    output_format: "ply",
  });
  const [prepared, ply] = await Promise.all([fetchResult(data[0]), fetchResult(data[1])]);
  return { prepared, ply, info: String(data[3] ?? "") };
}

export interface Gaussians {
  n: number;
  pos: Float32Array; // xyz, upright (y up, figure faces +z)
  dc: Float32Array; // f_dc rgb
  opacity: Float32Array; // logit
  scale: Float32Array; // log scale xyz
  rot: Float32Array; // quaternion w x y z
}

export function parsePly(buf: Buffer): Gaussians {
  const end = buf.indexOf("end_header\n");
  if (end < 0) throw new Error("Not a PLY file");
  const header = buf.subarray(0, end).toString("latin1").split("\n");
  if (!header.some((l) => l.startsWith("format binary_little_endian"))) throw new Error("Only binary little-endian PLY is supported");
  const n = Number(header.find((l) => l.startsWith("element vertex"))!.split(" ")[2]);
  const props = header.filter((l) => l.startsWith("property float")).map((l) => l.split(" ")[2]);
  const stride = props.length;
  const body = new Float32Array(buf.buffer.slice(buf.byteOffset + end + 11, buf.byteOffset + end + 11 + n * stride * 4));
  const ix = (name: string) => {
    const i = props.indexOf(name);
    if (i < 0) throw new Error(`PLY is missing ${name}`);
    return i;
  };
  const I = { x: ix("x"), y: ix("y"), z: ix("z"), r: ix("f_dc_0"), o: ix("opacity"), s: ix("scale_0"), q: ix("rot_0") };
  const g: Gaussians = { n, pos: new Float32Array(n * 3), dc: new Float32Array(n * 3), opacity: new Float32Array(n), scale: new Float32Array(n * 3), rot: new Float32Array(n * 4) };
  for (let i = 0; i < n; i++) {
    const b = i * stride;
    // 180 degrees about the view (z) axis: x -> -x, y -> -y. Quaternion: q' = (0,0,0,1) * q
    g.pos[i * 3] = -body[b + I.x];
    g.pos[i * 3 + 1] = -body[b + I.y];
    g.pos[i * 3 + 2] = body[b + I.z];
    for (let c = 0; c < 3; c++) {
      g.dc[i * 3 + c] = body[b + I.r + c];
      g.scale[i * 3 + c] = body[b + I.s + c];
    }
    g.opacity[i] = body[b + I.o];
    const w = body[b + I.q], x = body[b + I.q + 1], y = body[b + I.q + 2], z = body[b + I.q + 3];
    // (0,0,0,1) ⊗ (w,x,y,z) = (-z, -y, x, w)
    g.rot[i * 4] = -z;
    g.rot[i * 4 + 1] = -y;
    g.rot[i * 4 + 2] = x;
    g.rot[i * 4 + 3] = w;
  }
  return g;
}

const SH_C0 = 0.28209479177387814;
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const quantile = (arr: Float32Array | number[], q: number) => {
  const s = Float32Array.from(arr).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
};

export interface CleanOptions {
  /** drop gaussians whose opacity is below this */
  minOpacity?: number;
  /** dark fringe: drop gaussians darker than this luminance that sit on the outer shell */
  fringeLum?: number;
  /** how close to the silhouette counts as the outer shell, as a fraction of the local radius */
  shell?: number;
}

/**
 * Remove the dark fringe TripoSplat leaves where the cutout met its black canvas.
 * Fringe gaussians are dark, semi-transparent and sit on the outside of each horizontal
 * slice; dark hair and clothing inside the silhouette are kept.
 */
export function clean(g: Gaussians, o: CleanOptions = {}) {
  const minOpacity = o.minOpacity ?? 0.03;
  const fringeLum = o.fringeLum ?? 0.16;
  const shell = o.shell ?? 0.82;
  const keep = new Uint8Array(g.n).fill(1);
  const lum = new Float32Array(g.n);
  const alpha = new Float32Array(g.n);
  for (let i = 0; i < g.n; i++) {
    const r = 0.5 + SH_C0 * g.dc[i * 3], gg = 0.5 + SH_C0 * g.dc[i * 3 + 1], b = 0.5 + SH_C0 * g.dc[i * 3 + 2];
    lum[i] = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
    alpha[i] = sigmoid(g.opacity[i]);
    if (alpha[i] < minOpacity) keep[i] = 0;
  }
  // per horizontal slice: centre and outer radius in the x/z plane
  const ys = g.pos.filter((_, k) => k % 3 === 1);
  const y0 = quantile(ys, 0.001), y1 = quantile(ys, 0.999);
  const SL = 160;
  const cx = new Float32Array(SL), cz = new Float32Array(SL), cnt = new Float32Array(SL);
  const slice = (y: number) => Math.min(SL - 1, Math.max(0, Math.floor(((y - y0) / (y1 - y0)) * SL)));
  for (let i = 0; i < g.n; i++) {
    if (!keep[i] || alpha[i] < 0.5) continue;
    const s = slice(g.pos[i * 3 + 1]);
    cx[s] += g.pos[i * 3];
    cz[s] += g.pos[i * 3 + 2];
    cnt[s]++;
  }
  for (let s = 0; s < SL; s++) if (cnt[s]) { cx[s] /= cnt[s]; cz[s] /= cnt[s]; }
  const radii: number[][] = Array.from({ length: SL }, () => []);
  for (let i = 0; i < g.n; i++) {
    if (!keep[i] || alpha[i] < 0.5) continue;
    const s = slice(g.pos[i * 3 + 1]);
    radii[s].push(Math.hypot(g.pos[i * 3] - cx[s], g.pos[i * 3 + 2] - cz[s]));
  }
  const rmax = radii.map((r) => (r.length ? quantile(r, 0.98) : 0));
  let fringe = 0, faint = 0;
  for (let i = 0; i < g.n; i++) {
    if (!keep[i]) { faint++; continue; }
    const s = slice(g.pos[i * 3 + 1]);
    const d = Math.hypot(g.pos[i * 3] - cx[s], g.pos[i * 3 + 2] - cz[s]);
    if (lum[i] < fringeLum && rmax[s] > 0 && d > shell * rmax[s] && alpha[i] < 0.9) {
      keep[i] = 0;
      fringe++;
    }
  }
  return { g: subset(g, keep), removed: { faint, fringe } };
}

function subset(g: Gaussians, keep: Uint8Array): Gaussians {
  let n = 0;
  for (let i = 0; i < g.n; i++) n += keep[i];
  const o: Gaussians = { n, pos: new Float32Array(n * 3), dc: new Float32Array(n * 3), opacity: new Float32Array(n), scale: new Float32Array(n * 3), rot: new Float32Array(n * 4) };
  let j = 0;
  for (let i = 0; i < g.n; i++) {
    if (!keep[i]) continue;
    o.pos.set(g.pos.subarray(i * 3, i * 3 + 3), j * 3);
    o.dc.set(g.dc.subarray(i * 3, i * 3 + 3), j * 3);
    o.scale.set(g.scale.subarray(i * 3, i * 3 + 3), j * 3);
    o.rot.set(g.rot.subarray(i * 4, i * 4 + 4), j * 4);
    o.opacity[j] = g.opacity[i];
    j++;
  }
  return o;
}

/** Hamilton product a ⊗ b, quaternions as (w, x, y, z). */
function qmul(a: number[], b: number[]) {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}

/** Rotate every gaussian (position and orientation) by quaternion r about the origin. */
function rotateAll(g: Gaussians, r: number[]) {
  const [w, x, y, z] = r;
  // rotation matrix from r
  const m = [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
  ];
  for (let i = 0; i < g.n; i++) {
    const px = g.pos[i * 3], py = g.pos[i * 3 + 1], pz = g.pos[i * 3 + 2];
    g.pos[i * 3] = m[0] * px + m[1] * py + m[2] * pz;
    g.pos[i * 3 + 1] = m[3] * px + m[4] * py + m[5] * pz;
    g.pos[i * 3 + 2] = m[6] * px + m[7] * py + m[8] * pz;
    const q = qmul(r, [g.rot[i * 4], g.rot[i * 4 + 1], g.rot[i * 4 + 2], g.rot[i * 4 + 3]]);
    g.rot.set(q, i * 4);
  }
}

/**
 * Stand the figure up straight. Single-image reconstruction often tilts the body by
 * the camera's pitch; fit the body's centre line (legs and torso, not head or feet)
 * and rotate so it is vertical. Returns the correction in degrees.
 */
export function straighten(g: Gaussians) {
  const m = measure(g);
  const H = m.maxY - m.minY;
  const lo = m.minY + 0.08 * H, hi = m.minY + 0.86 * H;
  const SL = 24;
  const sx = new Float64Array(SL), sz = new Float64Array(SL), sn = new Float64Array(SL);
  for (let i = 0; i < g.n; i++) {
    if (sigmoid(g.opacity[i]) < 0.5) continue;
    const y = g.pos[i * 3 + 1];
    if (y < lo || y >= hi) continue;
    const k = Math.min(SL - 1, Math.floor(((y - lo) / (hi - lo)) * SL));
    sx[k] += g.pos[i * 3];
    sz[k] += g.pos[i * 3 + 2];
    sn[k]++;
  }
  // least-squares slope of the slice centroids against height
  let n = 0, my = 0, mx = 0, mz = 0;
  const pts: [number, number, number][] = [];
  for (let k = 0; k < SL; k++) {
    if (!sn[k]) continue;
    const y = lo + ((k + 0.5) / SL) * (hi - lo);
    pts.push([y, sx[k] / sn[k], sz[k] / sn[k]]);
    my += y; mx += sx[k] / sn[k]; mz += sz[k] / sn[k]; n++;
  }
  my /= n; mx /= n; mz /= n;
  let vyy = 0, vxy = 0, vzy = 0;
  for (const [y, x, z] of pts) {
    vyy += (y - my) ** 2;
    vxy += (x - mx) * (y - my);
    vzy += (z - mz) * (y - my);
  }
  const ax = Math.atan(vxy / vyy); // lean along x: rotate about z
  const az = Math.atan(vzy / vyy); // lean along z: rotate about x
  const rz = [Math.cos(ax / 2), 0, 0, Math.sin(ax / 2)];
  const rx = [Math.cos(-az / 2), Math.sin(-az / 2), 0, 0];
  rotateAll(g, qmul(rx, rz));
  return { aboutZDeg: +((ax * 180) / Math.PI).toFixed(2), aboutXDeg: +((-az * 180) / Math.PI).toFixed(2) };
}

/** Robust bounds, ignoring stray gaussians. */
export function measure(g: Gaussians) {
  const xs: number[] = [], ys: number[] = [], zs: number[] = [];
  for (let i = 0; i < g.n; i++) {
    if (sigmoid(g.opacity[i]) < 0.5) continue;
    xs.push(g.pos[i * 3]);
    ys.push(g.pos[i * 3 + 1]);
    zs.push(g.pos[i * 3 + 2]);
  }
  const lo = 0.0015, hi = 0.9985;
  return {
    minY: quantile(ys, lo),
    maxY: quantile(ys, hi),
    centerX: (quantile(xs, lo) + quantile(xs, hi)) / 2,
    centerZ: (quantile(zs, lo) + quantile(zs, hi)) / 2,
  };
}

/** Transform in place: centre on the feet, scale to the given height (metres). */
export function normalise(g: Gaussians, heightM: number) {
  const m = measure(g);
  const s = heightM / (m.maxY - m.minY);
  for (let i = 0; i < g.n; i++) {
    g.pos[i * 3] = (g.pos[i * 3] - m.centerX) * s;
    g.pos[i * 3 + 1] = (g.pos[i * 3 + 1] - m.minY) * s;
    g.pos[i * 3 + 2] = (g.pos[i * 3 + 2] - m.centerZ) * s;
    for (let c = 0; c < 3; c++) g.scale[i * 3 + c] += Math.log(s);
  }
  return s;
}

/** Colour statistics, used to match the photo and the splat. */
export function meanColour(g: Gaussians) {
  const acc = [0, 0, 0];
  let w = 0;
  for (let i = 0; i < g.n; i++) {
    const a = sigmoid(g.opacity[i]);
    for (let c = 0; c < 3; c++) acc[c] += a * Math.min(1, Math.max(0, 0.5 + SH_C0 * g.dc[i * 3 + c]));
    w += a;
  }
  return acc.map((v) => v / w);
}

/**
 * Niantic SPZ v2 (MIT): gzip( header | positions 24-bit fixed | alpha u8 | colour u8 | log-scale u8 | rotation xyz u8 ).
 */
export function writeSpz(g: Gaussians, fractionalBits = 12): Buffer {
  const n = g.n;
  const header = Buffer.alloc(16);
  header.writeUInt32LE(0x5053474e, 0); // "NGSP"
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(n, 8);
  header.writeUInt8(0, 12); // sh degree
  header.writeUInt8(fractionalBits, 13);
  header.writeUInt8(0, 14); // flags
  header.writeUInt8(0, 15);
  const pos = Buffer.alloc(n * 9);
  const alpha = Buffer.alloc(n);
  const col = Buffer.alloc(n * 3);
  const scl = Buffer.alloc(n * 3);
  const rot = Buffer.alloc(n * 3);
  const u8 = (v: number) => Math.min(255, Math.max(0, Math.round(v)));
  const fx = 1 << fractionalBits;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      let v = Math.round(g.pos[i * 3 + c] * fx);
      v = Math.max(-(1 << 23), Math.min((1 << 23) - 1, v));
      const o = (i * 3 + c) * 3;
      pos[o] = v & 0xff;
      pos[o + 1] = (v >> 8) & 0xff;
      pos[o + 2] = (v >> 16) & 0xff;
      col[i * 3 + c] = u8(g.dc[i * 3 + c] * (0.15 * 255) + 0.5 * 255);
      scl[i * 3 + c] = u8((g.scale[i * 3 + c] + 10) * 16);
    }
    alpha[i] = u8(sigmoid(g.opacity[i]) * 255);
    let w = g.rot[i * 4], x = g.rot[i * 4 + 1], y = g.rot[i * 4 + 2], z = g.rot[i * 4 + 3];
    const len = Math.hypot(w, x, y, z) || 1;
    const sgn = w < 0 ? -1 : 1;
    w *= sgn / len; x *= sgn / len; y *= sgn / len; z *= sgn / len;
    rot[i * 3] = u8(x * 127.5 + 127.5);
    rot[i * 3 + 1] = u8(y * 127.5 + 127.5);
    rot[i * 3 + 2] = u8(z * 127.5 + 127.5);
  }
  return gzipSync(Buffer.concat([header, pos, alpha, col, scl, rot]), { level: 9 });
}
