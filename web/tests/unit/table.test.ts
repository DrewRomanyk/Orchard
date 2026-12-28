// Guards nothing
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { drawing, rowsOf, ticksFor } from "../../src/ui/table.ts";
import { sayTicks } from "../../src/ui/words.ts";

const CASES = JSON.parse(readFileSync(new URL("../../../contracts/worker-tools/tables.json", import.meta.url), "utf8")) as { text: string; rows?: string[][] }[];

test("a table is read as the Host reads it", () => {
  for (const { text, rows } of CASES) assert.deepEqual(rowsOf(text), rows, JSON.stringify(text));
});

test("an axis has round numbers around everything, and bars begin at zero", () => {
  assert.deepEqual(ticksFor(3, 41, true), [0, 20, 40, 60]);
  assert.deepEqual(ticksFor(-3, 7, true), [-5, -2.5, 0, 2.5, 5, 7.5]);
  assert.deepEqual(ticksFor(0.1, 0.3, true), [0, 0.1, 0.2, 0.3]);
  assert.deepEqual(ticksFor(0, 0, true), [0, 0.25, 0.5, 0.75, 1]);
  const near = ticksFor(1000, 1010, false);
  assert.ok(near[0]! >= 990, "a line says more without the empty space down to zero");
  assert.deepEqual(sayTicks([0, 20_000]), ["0", "20K"]);
});

test("a chart draws what stands in the table, and leaves a gap where nothing does", () => {
  const drawn = drawing([["n", "a", "b"], ["1", "4", ""], ["2", "5", "x"], ["10", "6", "7"]], { kind: "line", x: "n", y: ["a", "b"], before: "a" })!;
  assert.deepEqual(drawn.series, [{ name: "a", before: true, values: [4, 5, 6] }, { name: "b", before: false, values: [undefined, undefined, 7] }]);
  assert.deepEqual(drawn.places, [0, 1 / 9, 1], "as far apart as the numbers are");
  const days = drawing([["day", "a"], ["2026-01-01", "1"], ["2026-01-02", "1"], ["2026-01-05", "2"]], { kind: "line", x: "day", y: ["a"] })!;
  assert.deepEqual(days.places, [0, 0.25, 1]);
  const words = drawing([["w", "a"], ["b", "1"], ["a", "1"], ["c", "2"]], { kind: "line", x: "w", y: ["a"] })!;
  assert.deepEqual(words.places, [0, 0.5, 1]);
  assert.equal(drawing([["n", "a"], ["1", "4"]], { kind: "bar", x: "n", y: ["c"] }), undefined);
});
