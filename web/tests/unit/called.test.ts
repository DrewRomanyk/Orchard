import assert from "node:assert/strict";
import { test } from "node:test";
import { called } from "../../src/screens/called.ts";

test("a model is called what people call it, and by its own name only if that says too little", () => {
  const opus = { name: "opus", title: "Opus 5.6", standsFor: "claude-opus-5-6" }, bare = { name: "gpt-next" };
  assert.equal(called(opus, [opus, bare]), "Opus 5.6");
  assert.equal(called(bare, [opus, bare]), "gpt-next");
  const twin = { name: "opus-old", title: "Opus 5.6" };
  assert.deepEqual([opus, twin].map((one) => called(one, [opus, twin])), ["Opus 5.6 (opus)", "Opus 5.6 (opus-old)"]);
});
