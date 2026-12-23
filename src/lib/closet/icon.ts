import { TYPE_LABEL, type GarmentType } from "./types";

/**
 * A plain picture for an item with no clean photo of its own: its colour and a simple outline
 * of its type, never a crop of a person. The item is marked "Needs a new photo".
 */
const PATHS: Partial<Record<GarmentType | "clothes", string>> = {
  bag: "M30 42h40l4 40H26zM40 42v-6a10 10 0 0 1 20 0v6",
  belt: "M14 46h72v10H14zM44 42h14v18H44z",
  watch: "M40 18h20l3 18H37zM40 82h20l3-18H37zM50 50m-16 0a16 16 0 1 0 32 0a16 16 0 1 0-32 0",
  jewellery: "M26 30q24 44 48 0M50 64m-7 0a7 7 0 1 0 14 0a7 7 0 1 0-14 0",
  sunglasses: "M14 44h72M18 44q2 18 14 18t14-18M54 44q2 18 14 18t14-18",
  hat: "M20 64h60M32 64q0-30 18-30t18 30",
  scarf: "M34 18h32v26l-6 40H48l-2-36-12-4z",
  tie: "M44 18h12l-2 10 8 40-12 14-12-14 8-40z",
  shoes: "M18 64h64v8H18zM18 64q0-16 14-18l14 8 20 4q16 2 16 6",
  clothes: "M34 20l-16 10 6 14 8-4v40h36V40l8 4 6-14-16-10q-8 8-16 0z",
};

export function typeIcon(type: GarmentType, hex: string) {
  const c = document.createElement("canvas");
  c.width = 480;
  c.height = 600;
  const g = c.getContext("2d")!;
  const d = PATHS[type] ?? PATHS.clothes!;
  g.save();
  g.translate(90, 120);
  g.scale(3, 3);
  const p = new Path2D(d);
  g.fillStyle = hex;
  g.globalAlpha = 0.9;
  g.fill(p, "evenodd");
  g.globalAlpha = 1;
  g.lineWidth = 2;
  g.lineJoin = "round";
  g.strokeStyle = "rgba(31,27,23,0.55)";
  g.stroke(p);
  g.restore();
  g.fillStyle = "rgba(31,27,23,0.7)";
  g.font = "600 28px system-ui, sans-serif";
  g.textAlign = "center";
  g.fillText(TYPE_LABEL[type], 240, 520);
  return c;
}
