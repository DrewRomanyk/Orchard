// Guards nothing
// node --test scripts/first-wrong.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { brief, firstWrong } from "./first-wrong.mjs";

test("the first line is the one that names the fault and its place", () => {
  for (const [said, line] of [
    ["    Checking w v0.1.0 (/w)\nerror[E0308]: mismatched types\n --> src/lib.rs:1:20\n  |\nerror: could not compile `w` (lib)",
      "error[E0308]: mismatched types  src/lib.rs:1:20"],
    ["error: unused variable: `x`\n --> src/lib.rs:1:24\n", "error: unused variable: `x`  src/lib.rs:1:24"],
    ["test good ... ok\ntest t ... FAILED\n\n---- t stdout ----\n\nthread 't' (26) panicked at src/lib.rs:1:17:\nassertion `left == right` failed: numbers\n  left: 1\n\nerror: test failed, to rerun pass `--lib`",
      "thread 't' (26) panicked at src/lib.rs:1:17:  assertion `left == right` failed: numbers"],
    ["---- t stdout ----\nerror: pathspec 'x' did not match\nthread 't' panicked at a.rs:1:1:\nwhy", "thread 't' panicked at a.rs:1:1:  why"],
    ["---- one bad stdout ----\nwhy it broke\nIt ended with 1.", "---- one bad stdout ----"],
    ["Types ended with 2:\nsrc/text/inert.ts(169,14): error TS2322: Type 'string' is not assignable to type 'number'.",
      "src/text/inert.ts(169,14): error TS2322: Type 'string' is not assignable to type 'number'."],
    ["\x1b[31mDiff in /w/src/lib.rs:1:\x1b[m\n-a\n+b", "Diff in /w/src/lib.rs:1:"],
    ["..X\n\nFailed tests:\n\n✖ breaks (0.6ms)\n  Error: why\n      at a.ts:1:62", "✖ breaks (0.6ms)  Error: why"],
    ["  1) [desktop] › work.spec.ts:5:1 › opens ─────\n\n    Error: expect(locator).toBeVisible() failed\n", "1) [desktop] › work.spec.ts:5:1 › opens ─────  Error: expect(locator).toBeVisible() failed"],
    ["F.\nFAIL: test_a (__main__.T.test_a)\nTraceback (most recent call last):\n  File \"t.py\", line 3, in test_a\nAssertionError: 1 != 2\n", "FAIL: test_a (__main__.T.test_a)  AssertionError: 1 != 2"],
    ["AssertionError [ERR_ASSERTION]: README.md missing docs/none.md\n    at checkDocs", "AssertionError [ERR_ASSERTION]: README.md missing docs/none.md"],
    ["Nobody knows these words.\n\n", "Nobody knows these words."],
    ["", "It said nothing."],
  ]) assert.equal(firstWrong(said).line, line);
});

test("a short output is whole without its progress, and of a long one the fault is in the part", () => {
  const build = "   Compiling a v1.0.0\n    Finished `test` profile in 0.4s\n";
  assert.deepEqual(brief(build + "test good ... ok\nerror: no\n"), { line: "error: no", text: "error: no", isCut: false });
  const many = (what) => Array.from({ length: 500 }, (_, n) => `${what} ${n}`).join("\n");
  const { text, isCut } = brief(`${many("before")}\nerror: here\n --> a.rs:1:1\n${many("after")}`);
  assert(isCut);
  assert.equal(text.split("\n").length, 120);
  assert.match(text, /^before 495\n[^]*\nerror: here\n --> a\.rs:1:1\nafter 0\n/);
  // Something wrong at the very end still comes with what stands above it.
  assert.equal(brief(`${many("before")}\nerror: here`).text.split("\n").length, 120);
});
