/**
 * Shared tour state. Written by the scroll timeline, read every frame by the
 * 3D scene, and by the overlay through `subscribe` (only when the stop changes).
 */
type Listener = () => void;

export const tour = {
  /** smoothed progress, 0 .. STOPS.length - 1 */
  p: 0,
  /** nearest stop index */
  stop: 0,
  reducedMotion: false,
};

const listeners = new Set<Listener>();

export function setProgress(p: number) {
  tour.p = p;
  const s = Math.round(p);
  if (s !== tour.stop) {
    tour.stop = s;
    listeners.forEach((l) => l());
  }
}

export function subscribe(l: Listener) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export const getStop = () => tour.stop;

/** Progress the scene should show. `window.__freeze` pins it for screenshots. */
export function currentP() {
  const f = typeof window !== "undefined" ? (window as unknown as { __freeze?: number }).__freeze : undefined;
  if (typeof f === "number") return f;
  return tour.reducedMotion ? Math.round(tour.p) : tour.p;
}
