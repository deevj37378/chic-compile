/**
 * Lets the panels and the stylist read what the 3D view shows right now.
 * Scene registers its renderer; captureView() renders a fresh frame and returns a small JPEG.
 */
type Capture = () => string | null;
let capture: Capture | null = null;

export function registerCapture(fn: Capture | null) {
  capture = fn;
}

/** A 768-px JPEG of the current view, or null before the scene is ready. */
export function captureView(): string | null {
  try {
    return capture?.() ?? null;
  } catch {
    return null;
  }
}
