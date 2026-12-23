import * as THREE from "three";

/**
 * The scroll tour. Progress runs from 0 (hero) to STOPS.length - 1 (last room).
 * Positions are three.js world coordinates (metres, Y up). The Blender plan uses
 * X east / Y north; three.js z = -blenderY.
 */

export type StopId = "hero" | "plan" | "closet" | "atelier" | "lookbook";

export interface Stop {
  id: StopId;
  label: string;
  index?: string;
  title?: string;
  body?: string;
  note?: string;
}

export const STOPS: Stop[] = [
  { id: "hero", label: "Home" },
  {
    id: "plan",
    label: "Plan",
    index: "00",
    title: "Your home, roof off",
    body: "Three rooms: your closet, the Atelier where you try things on, and the Lookbook. Scroll to walk through.",
  },
  {
    id: "closet",
    label: "Closet",
    index: "01",
    title: "The Living Closet",
    body: "Everything you own hangs here, grouped by type. Pieces you have not worn in 90 days move to the dim corner.",
  },
  {
    id: "atelier",
    label: "Atelier",
    index: "02",
    title: "The Atelier",
    body: "A life-size you, wearing the outfit you are planning. Turn around, change a piece, and talk it through with the stylist.",
    note: "Try-on images are AI-generated visualisations, not proof of fit",
  },
  {
    id: "lookbook",
    label: "Lookbook",
    index: "03",
    title: "The Lookbook",
    body: "Saved looks hang here in frames, with your week planned on the board beside them. Pick a look to wear it again in the Atelier.",
  },
];

/** World anchors (three.js coordinates). */
export const FIGURE_POS = new THREE.Vector3(11.2, 0.18, -3.0);
/** The sample person in public/figures/ (made by scripts/make-figure.ts). */
export const SAMPLE_FIGURE = "sample-woman";
/** Where the Atelier stop looks from; the figure faces this point. */
export const ATELIER_VIEW = new THREE.Vector3(7.95, 1.45, -2.55);
export const FIGURE_FACING = Math.atan2(ATELIER_VIEW.x - FIGURE_POS.x, ATELIER_VIEW.z - FIGURE_POS.z);

interface Key {
  p: number; // tour progress at which the camera passes this point
  pos: [number, number, number];
  look: [number, number, number];
  fov: number;
}

// Hand-placed path. Whole numbers are the stops; fractional keys are waypoints
// (door centres, the descent into the closet) that keep the glide inside the walls.
const KEYS: Key[] = [
  { p: 0, pos: [-15, 11.5, 17], look: [3.2, -1.2, -6.4], fov: 30 },
  { p: 1, pos: [7.6, 27, 5.5], look: [7.9, 0, -6.6], fov: 34 },
  { p: 1.55, pos: [2.6, 9.0, 3.2], look: [3.6, 0.4, -3.6], fov: 44 },
  { p: 2, pos: [1.9, 1.6, -0.85], look: [4.7, 1.0, -5.6], fov: 54 },
  { p: 2.45, pos: [5.9, 1.5, -2.95], look: [9.5, 1.4, -3.05], fov: 52 },
  { p: 2.62, pos: [7.0, 1.5, -3.05], look: [11.0, 1.25, -3.0], fov: 50 },
  { p: 3, pos: [ATELIER_VIEW.x, ATELIER_VIEW.y, ATELIER_VIEW.z], look: [11.2, 1.0, -3.02], fov: 46 },
  { p: 3.4, pos: [10.4, 1.5, -4.55], look: [10.9, 1.45, -8.5], fov: 52 },
  { p: 3.62, pos: [10.9, 1.5, -6.0], look: [10.6, 1.4, -10.5], fov: 54 },
  { p: 4, pos: [11.3, 1.5, -6.75], look: [9.9, 1.3, -13.0], fov: 56 },
];

const posCurve = new THREE.CatmullRomCurve3(
  KEYS.map((k) => new THREE.Vector3(...k.pos)),
  false,
  "centripetal",
);
const lookCurve = new THREE.CatmullRomCurve3(
  KEYS.map((k) => new THREE.Vector3(...k.look)),
  false,
  "centripetal",
);

const ease = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * t);

/** Ease between stops so the camera settles calmly on each one. */
export function easedProgress(p: number) {
  const max = STOPS.length - 1;
  const c = Math.min(Math.max(p, 0), max);
  const i = Math.min(Math.floor(c), max - 1);
  return i + ease(c - i);
}

function curveParam(p: number) {
  const n = KEYS.length - 1;
  for (let k = 0; k < n; k++) {
    const a = KEYS[k];
    const b = KEYS[k + 1];
    if (p <= b.p || k === n - 1) {
      const f = Math.min(Math.max((p - a.p) / (b.p - a.p), 0), 1);
      return { u: (k + f) / n, k, f };
    }
  }
  return { u: 1, k: n - 1, f: 1 };
}

export function cameraAt(p: number, outPos: THREE.Vector3, outLook: THREE.Vector3) {
  const e = easedProgress(p);
  const { u, k, f } = curveParam(e);
  posCurve.getPoint(u, outPos);
  lookCurve.getPoint(u, outLook);
  const fov = THREE.MathUtils.lerp(KEYS[k].fov, KEYS[k + 1].fov, f);
  return fov;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Scene parameters that follow the tour. */
export function sceneAt(p: number) {
  const e = easedProgress(p);
  return {
    colour: smooth(1.05, 1.6, e), // clay -> materials
    interior: smooth(1.5, 1.95, e), // studio backdrop -> sunset sky
    hero: 1 - smooth(0.05, 0.45, p),
  };
}
