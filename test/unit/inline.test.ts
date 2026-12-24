import { test } from "node:test";
import assert from "node:assert/strict";
import { inlineSegments } from "../../src/lib/text/inline.ts";
import { promisesAction } from "../../src/lib/agent/run.ts";

test("bold is kept, other markdown markers are removed", () => {
  assert.deepEqual(inlineSegments("Try the **navy blazer** with *cream* trousers"), [{ text: "Try the " }, { text: "navy blazer", bold: true }, { text: " with cream trousers" }]);
  assert.deepEqual(inlineSegments("**unclosed bold"), [{ text: "unclosed bold" }]);
  assert.equal(inlineSegments("## Ideas\n* one").map((s) => s.text).join(""), "Ideas\n• one");
  assert.equal(inlineSegments("<b>hi</b>")[0].text, "<b>hi</b>", "returned as text, React escapes it");
});

test("a promised search without a tool call is caught", () => {
  assert.ok(promisesAction("Great choice! I'll search for some sharp options."));
  assert.ok(promisesAction("Let me find a few black suits for you"));
  assert.ok(!promisesAction("Here are three looks from your closet."));
  assert.ok(!promisesAction("What is your budget?"));
});
