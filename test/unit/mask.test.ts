// The figure mask: floating pieces are dropped, holes inside the person filled, edges cleaned.
import { test } from "node:test";
import assert from "node:assert/strict";
import { keepPerson, decontaminate, bbox, dilate, erode } from "../../src/lib/figure/mask.ts";

const W = 60, H = 100;
function plane(fill: (x: number, y: number) => number) {
  const a = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) a[y * W + x] = fill(x, y);
  return a;
}
// a "person" (tall box) plus a floating "door fragment" above the head and a separate "towel"
const person = (x: number, y: number) => x >= 20 && x < 40 && y >= 20 && y < 95;
const door = (x: number, y: number) => x >= 15 && x < 45 && y >= 2 && y < 12;
const towel = (x: number, y: number) => x >= 46 && x < 56 && y >= 50 && y < 70;

test("only the person is kept: door fragments and separate held items are dropped", () => {
  const alpha = plane((x, y) => (person(x, y) || door(x, y) || towel(x, y) ? 255 : 0));
  const seed = plane((x, y) => (person(x, y) && y > 25 && y < 90 ? 1 : 0));
  const r = keepPerson(alpha, seed, W, H);
  const b = bbox(r.alpha, W, H)!;
  assert.deepEqual([b.y0, b.y1], [20, 94], "height runs from the head to the soles only");
  assert.ok(b.x1 < 45);
  assert.equal(r.dropped, 30 * 10 + 10 * 20);
});

test("a hole inside the person (dark clothes on a dark doorway) is filled", () => {
  const alpha = plane((x, y) => (person(x, y) && !(x >= 25 && x < 35 && y >= 40 && y < 60) ? 255 : 0));
  const seed = plane((x, y) => (person(x, y) ? 1 : 0));
  const r = keepPerson(alpha, seed, W, H);
  assert.equal(r.alpha[50 * W + 30], 255);
});

test("the gap between an arm and the body stays open when the person model agrees", () => {
  const arm = (x: number, y: number) => (x >= 20 && x < 24 && y >= 30 && y < 70) || (x >= 28 && x < 40 && y >= 20 && y < 95) || (y >= 30 && y < 34 && x >= 20 && x < 40) || (y >= 66 && y < 70 && x >= 20 && x < 40);
  const alpha = plane((x, y) => (arm(x, y) ? 255 : 0));
  const seed = plane((x, y) => (arm(x, y) ? 1 : 0));
  const r = keepPerson(alpha, seed, W, H);
  assert.equal(r.alpha[50 * W + 26], 0);
});

test("soft edges lose the old background colour", () => {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const inside = x < 30;
      const edge = x === 30;
      rgba[i] = inside ? 200 : 0; // person red
      rgba[i + 1] = edge ? 255 : 0; // green spill from the background on the edge
      rgba[i + 2] = 0;
      rgba[i + 3] = inside ? 255 : edge ? 128 : 0;
    }
  decontaminate(rgba, W, H, 3);
  const i = (50 * W + 30) * 4;
  assert.ok(rgba[i + 1] < 140, `green ${rgba[i + 1]}`);
  assert.ok(rgba[i] > 80);
});

test("dilate and erode are inverse-ish on a box", () => {
  const m = plane((x, y) => (person(x, y) ? 1 : 0));
  const back = erode(dilate(m, W, H, 3), W, H, 3);
  assert.equal(back.reduce((a, b) => a + b, 0), m.reduce((a, b) => a + b, 0));
});
