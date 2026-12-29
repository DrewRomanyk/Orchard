// Guards nothing
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { drawing, isAlone, rowsOf, rowsToDraw, ticksFor, wayThrough } from "../../src/ui/table.ts";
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
  assert.deepEqual(ticksFor(0.1 + 0.2, 0.7 - 1e-17, false), [0, 0.2, 0.4, 0.6, 0.8]);
  assert.deepEqual(ticksFor(0, 0.3 + 1e-12, true), [0, 0.1, 0.2, 0.3], "what is left over by adding up needs no place of its own");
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

test("where round numbers would run together or leave something out, the axis has only its two ends", () => {
  const all: [least: number, most: number][] = [[-5e-324, 5e-324], [1e12, 1e12 + 20], [1e12 + 25, 1e12 + 125], [-1e12 - 125, -1e12 - 25], [1e17, 1e17 + 64]];
  for (const ends of all) assert.deepEqual(ticksFor(...ends, false), ends);
});

test("numbers that no axis can hold end in a chart with places for all, or in none", () => {
  const ends = (kind: "bar" | "line", rows: string[][]) => {
    const drawn = drawing([["x", "y"], ...rows], { kind, x: "x", y: ["y"] });
    if (!drawn) return undefined;
    const { places, ticks, series } = drawn, [low, top] = [ticks[0]!, ticks.at(-1)!];
    assert.ok(places.every((place) => place >= 0 && place <= 1), JSON.stringify(places));
    assert.ok(ticks.every((tick, i) => i === 0 || tick > ticks[i - 1]!), JSON.stringify(ticks));
    assert.ok(series[0]!.values.every((value) => value! >= low - (top - low) / 1000 && value! <= top + (top - low) / 1000), JSON.stringify(ticks));
    return rowsToDraw(kind, series[0]!.values, (n) => places[n]! * 300, (value) => (1 - (value - low) / (top - low)) * 200).length;
  };
  for (const kind of ["bar", "line"] as const) {
    assert.equal(ends(kind, [["1", "1234567890123"], ["2", "1234567890124"]]), 2);
    assert.equal(ends(kind, [["1", "10000000000000000"], ["2", "10000000000000002"]]), 2);
    assert.equal(ends(kind, [["-1e308", "1"], ["1e308", "2"], ["1.1e308", "3"]]), 3);
    assert.equal(ends(kind, [["1", "5e-324"], ["2", "1e-323"]]), 2);
    assert.equal(ends(kind, [["1", "-1e308"], ["2", "1e308"]]), undefined, "nothing can say how far apart they are");
  }
});

test("a chart draws every row while each has room, and leaves out only what has no value", () => {
  for (const kind of ["bar", "line"] as const) {
    const values = Array.from({ length: 300 }, (_, n) => (n % 7 === 3 ? undefined : (n * 37) % 100));
    assert.deepEqual(rowsToDraw(kind, values, (n) => n, (value) => 100 - value), values.flatMap((value, n) => (value === undefined ? [] : [n])));
    assert.deepEqual(rowsToDraw(kind, [], (n) => n, (value) => value), []);
  }
});

test("of a thousand rows at each pixel a chart draws few, and nobody sees that", () => {
  const [wide, high, many] = [20, 30, 20_000];
  const x = (n: number) => (n / many) * wide, y = (value: number) => high - value;
  const spot = (pixels: number) => Math.floor(pixels * 4);
  let seed = 7;
  const random = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
  const tables = {
    noise: () => random() * high,
    "one high row among low ones": (n: number) => (n === 14_321 ? high : 3 + random()),
    "many gaps": (n: number) => (n % 3 === 2 ? undefined : 20 + 15 * Math.sin(n / 2000) + random()),
    "rows that stand alone": (n: number) => (n % 2 ? undefined : random() * high),
    "a long gap": (n: number) => (n > 6000 && n < 12_000 ? undefined : 20 + random()),
  };
  for (const [name, valueOf] of Object.entries(tables)) {
    const values = Array.from({ length: many }, (_, n) => valueOf(n));
    for (const kind of ["bar", "line"] as const) {
      const rows = rowsToDraw(kind, values, x, y);
      assert.ok(rows.every((n, i) => values[n] !== undefined && (i === 0 || n > rows[i - 1]!)), "each once, in the order of the table");
      // What a chart covers at each place: a bar from the axis to its end, a line from row to row up to a gap.
      const covers = (some: number[]) => {
        const all = new Set<string>();
        some.forEach((n, i) => {
          const before = some[i - 1], isJoined = kind === "line" && before !== undefined && spot(x(before)) === spot(x(n)) && !values.slice(before, n).includes(undefined);
          const [from, to] = [spot(y(values[n]!)), kind === "bar" ? spot(high) : isJoined ? spot(y(values[before]!)) : spot(y(values[n]!))];
          for (let at = Math.min(from, to); at <= Math.max(from, to); at++) all.add(`${spot(x(n))} ${at}`);
        });
        return all;
      };
      const [seen, whole] = [covers(rows), covers(values.flatMap((value, n) => (value === undefined ? [] : [n])))];
      assert.equal(seen.size, whole.size, `${name}, ${kind}`);
      assert.ok([...whole].every((one) => seen.has(one)), `${name}, ${kind}`);
      // At most four for each quarter of a pixel. Rows between gaps have to say each height by themselves.
      if (kind === "bar" || !/gaps|alone/.test(name)) assert.ok(rows.length <= 4 * 4 * wide + 4, `${name}, ${kind}: ${rows.length}`);
      else assert.ok(rows.length < many / 2, `${name}, ${kind}: ${rows.length}`);
    }
  }
});

test("a line leaves a crowded place from its last row, and comes to one at its first", () => {
  const spread = (...places: number[]) => (n: number) => places[n]!;
  const y = (value: number) => 100 - value;
  assert.deepEqual(rowsToDraw("line", [5, 6, 0, 90, 6, 5, 5], spread(0, 0.01, 0.02, 0.03, 0.04, 0.05, 300), y), [0, 2, 3, 5, 6]);
  assert.deepEqual(rowsToDraw("line", [5, 5, 6, 90, 0, 6, 5], spread(0, 300, 300.01, 300.02, 300.03, 300.04, 300.05), y), [0, 1, 3, 4, 6]);
  assert.deepEqual(rowsToDraw("line", [0, 90, undefined, 5, 5], spread(0, 0.01, 0.02, 0.03, 300), y), [0, 1, 3, 4], "also when the rows before a gap were as high");
  assert.deepEqual(rowsToDraw("bar", [1, 2], () => NaN, y), [0, 1], "and it comes to an end if no row has a place");
});

test("a line ends at a gap, also at one between two rows that are drawn", () => {
  const way = (rows: number[], values: (number | undefined)[]) => wayThrough(rows, values, (n) => n, (value) => value);
  assert.equal(way([0, 1, 3, 5, 6], [1, 2, undefined, 3, undefined, 4, 5]), "M0 1L1 2M3 3M5 4L6 5");
  assert.equal(way([1, 4, 7, 9], [undefined, 1, 1, 1, 2, undefined, 2, 3, 3, 4]), "M1 1L4 2M7 3L9 4");
});

test("a row that stands alone keeps its sign beside a line that is as high", () => {
  assert.deepEqual([4, undefined, 4, undefined, 4, 4, 4].map((_, n, values) => isAlone(values, n)), [true, false, true, false, false, false, false]);
  const drawn = (values: (number | undefined)[]) => rowsToDraw("line", values, (n) => n / 100, (value) => 10 - value);
  assert.deepEqual(drawn([1, 5, 9, undefined, 5, undefined, 1, 9, 9]), [0, 2, 4, 6, 7, 8]);
  assert.deepEqual(drawn([5, undefined, 1, 9, undefined, 5, undefined, 9, 9]), [0, 2, 3, 7, 8], "one sign hides another at the same place");
  assert.deepEqual(drawn([5, undefined, 5, 5, undefined, 9, 9]), [0, 2, 3, 5, 6], "and no sign stands for a line");
});
