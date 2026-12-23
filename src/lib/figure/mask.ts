/**
 * Pure mask operations for the figure cut-out (no DOM, unit-tested):
 * the person model decides what belongs, BiRefNet gives the fine edge, then only what is
 * connected to the person is kept, holes inside the person are filled, and the colour of the
 * old background is removed from the soft edge.
 */

export interface Plane {
  w: number;
  h: number;
  d: Uint8Array;
}

/** Binary max filter (square, radius r) in two separable passes. */
export function dilate(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return m.slice();
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let run = -1e9;
    const row = y * w;
    // left to right: distance since last "on"
    const last = new Int32Array(w);
    for (let x = 0; x < w; x++) {
      if (m[row + x]) run = x;
      last[x] = run;
    }
    let next = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      if (m[row + x]) next = x;
      tmp[row + x] = x - last[x] <= r || next - x <= r ? 1 : 0;
    }
  }
  for (let x = 0; x < w; x++) {
    let run = -1e9;
    const last = new Int32Array(h);
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) run = y;
      last[y] = run;
    }
    let next = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) next = y;
      out[y * w + x] = y - last[y] <= r || next - y <= r ? 1 : 0;
    }
  }
  return out;
}

export function erode(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const inv = new Uint8Array(w * h);
  for (let i = 0; i < inv.length; i++) inv[i] = m[i] ? 0 : 1;
  const d = dilate(inv, w, h, r);
  for (let i = 0; i < d.length; i++) d[i] = d[i] ? 0 : 1;
  return d;
}

/** Label 4-connected components of `on` pixels. Returns labels (0 = off) and each component's size. */
export function components(on: Uint8Array, w: number, h: number) {
  const label = new Int32Array(w * h);
  const sizes: number[] = [0];
  const stack = new Int32Array(w * h);
  let n = 0;
  for (let i = 0; i < on.length; i++) {
    if (!on[i] || label[i]) continue;
    n++;
    let sp = 0;
    stack[sp++] = i;
    label[i] = n;
    let size = 0;
    while (sp) {
      const p = stack[--sp];
      size++;
      const x = p % w;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w];
      for (const q of nb) {
        if (q < 0 || q >= on.length || !on[q] || label[q]) continue;
        label[q] = n;
        stack[sp++] = q;
      }
    }
    sizes.push(size);
  }
  return { label, sizes, count: n };
}

/**
 * Keep only the parts of `alpha` that belong to the person: the component that covers the most
 * of `seed` (the person model's core). Everything not connected to it (door frames, furniture,
 * pieces of the background) is removed. Small enclosed holes where the person model says
 * "person" are filled. Returns the new alpha and the area that was dropped.
 */
export function keepPerson(alpha: Uint8Array, seed: Uint8Array, w: number, h: number) {
  const on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) on[i] = alpha[i] >= 128 ? 1 : 0;
  const { label, sizes, count } = components(on, w, h);
  if (!count) return { alpha: new Uint8Array(w * h), dropped: 0, kept: 0 };
  const hits = new Float64Array(count + 1);
  for (let i = 0; i < on.length; i++) if (label[i] && seed[i]) hits[label[i]]++;
  let best = 1;
  for (let k = 2; k <= count; k++) if (hits[k] > hits[best] || (hits[k] === hits[best] && sizes[k] > sizes[best])) best = k;
  // the kept component, grown by 2 px so its soft edge survives
  const keep = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) keep[i] = label[i] === best ? 1 : 0;
  const near = dilate(keep, w, h, 2);
  const out = new Uint8Array(w * h);
  let dropped = 0;
  for (let i = 0; i < out.length; i++) {
    if (near[i]) out[i] = alpha[i];
    else if (on[i]) dropped++;
  }
  // fill holes the person model says belong to the person (dark clothes against a dark doorway)
  const hole = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) hole[i] = out[i] < 128 ? 1 : 0;
  const hc = components(hole, w, h);
  const touches = new Uint8Array(hc.count + 1);
  for (let x = 0; x < w; x++) {
    touches[hc.label[x]] = 1;
    touches[hc.label[(h - 1) * w + x]] = 1;
  }
  for (let y = 0; y < h; y++) {
    touches[hc.label[y * w]] = 1;
    touches[hc.label[y * w + w - 1]] = 1;
  }
  const personInHole = new Float64Array(hc.count + 1);
  for (let i = 0; i < out.length; i++) if (hc.label[i] && seed[i]) personInHole[hc.label[i]]++;
  for (let i = 0; i < out.length; i++) {
    const k = hc.label[i];
    if (k && !touches[k] && personInHole[k] > hc.sizes[k] * 0.6) out[i] = 255;
  }
  return { alpha: out, dropped, kept: sizes[best] };
}

/** Box blur of a float plane, radius r, separable. */
function boxBlur(src: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0;
    const row = y * w;
    for (let x = -r; x <= r; x++) acc += src[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / n;
      acc += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = acc / n;
      acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

/**
 * Remove the old background's colour from the soft edge: semi-transparent pixels take the
 * colour of the solid person pixels next to them (no halo when placed in the room).
 */
export function decontaminate(rgba: Uint8ClampedArray, w: number, h: number, r = 4) {
  const wt = new Float32Array(w * h);
  const ch = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  for (let i = 0; i < w * h; i++) {
    const solid = rgba[i * 4 + 3] >= 250 ? 1 : 0;
    wt[i] = solid;
    for (let c = 0; c < 3; c++) ch[c][i] = rgba[i * 4 + c] * solid;
  }
  const bw = boxBlur(wt, w, h, r);
  const bc = ch.map((p) => boxBlur(p, w, h, r));
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3];
    if (a === 0 || a >= 250 || bw[i] < 1e-3) continue;
    // mix towards the nearby solid colour, more strongly the more transparent the pixel is
    const k = 1 - a / 255;
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.round(rgba[i * 4 + c] * (1 - k) + (bc[c][i] / bw[i]) * k);
  }
}

/** Bounding box of alpha ≥ threshold. */
export function bbox(alpha: Uint8Array, w: number, h: number, t = 24) {
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (alpha[y * w + x] >= t) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}
