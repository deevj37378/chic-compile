import assert from "node:assert/strict";
import { test } from "node:test";
import { pollDelay } from "../../src/lib/tryon/pace.ts";

test("polling starts quickly and stays under Clothsy's 30 polls a minute", () => {
  let t = 0;
  const at: number[] = [];
  for (let n = 0; t <= 180_000; n++) at.push((t += pollDelay(n)));
  assert.ok(at[0] <= 3000);
  for (const s of at) assert.ok(at.filter((x) => x >= s && x < s + 60_000).length <= 30, `too many polls after ${s} ms`);
});
