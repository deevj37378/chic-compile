/**
 * A temporary camera framing laid over the scroll tour (e.g. stepping up to the open wardrobe).
 * The camera rig blends towards it and back; scrolling away clears it.
 */
export interface CamShot {
  pos: [number, number, number];
  look: [number, number, number];
  fov: number;
}
export const camFocus: { shot: CamShot | null; w: number } = { shot: null, w: 0 };
export const setCamFocus = (shot: CamShot | null) => {
  if (shot) camFocus.shot = shot;
  (camFocus as { want?: boolean }).want = !!shot;
};
export const camFocusWanted = () => !!(camFocus as { want?: boolean }).want;
