// Guards nothing
import assert from "node:assert/strict";
import { test } from "node:test";
import { draw, settle, type Placed, type Tie } from "../../src/ui/graph.ts";

const SIZES = { width: 240, height: 80, across: 56, down: 16 };
const ties = (...all: string[]): Tie[] => all.map((one) => {
  const [from, to] = one.replace("!", "").split(">") as [string, string];
  return { from, to, ...(one.includes("!") && { own: true }) };
});
const of = (ids: string, ...all: string[]) => draw(ids.split(""), ties(...all), SIZES);
const names = ({ columns }: Placed<Tie>) => columns.map((some) => some.map(({ id }) => id).join(""));
const lines = (part: Placed<Tie>) => part.lines.map(({ tie }) => `${tie.from}>${tie.to}`).sort();

function apart(part: Placed<Tie>): void {
  for (const some of part.columns) {
    some.forEach(({ y }, i) => {
      assert.ok(y >= 40 && y <= part.height - 40, "a card is cut off");
      if (i) assert.ok(y - some[i - 1]!.y >= 96, "two cards touch");
    });
  }
}

test("what waits stands behind everything that it waits for", () => {
  const { parts: [part], loose } = of("abcde", "a>b", "b>c", "a>d", "d>c");
  assert.deepEqual(names(part!).map((some) => [...some].sort().join("")), ["a", "bd", "c"]);
  assert.deepEqual(loose, ["e"]);
  apart(part!);
  assert.equal(part!.width, 3 * 240 + 2 * 56);
});

test("what waits for nothing stands right before what waits for it", () => {
  const { parts: [part] } = of("abcx", "a>b", "b>c", "x>c");
  assert.deepEqual(names(part!).map((some) => [...some].sort().join("")), ["a", "bx", "c"]);
});

test("a line that a longer way already says is left out, unless it says something of its own", () => {
  assert.deepEqual(lines(of("abc", "a>b", "b>c", "a>c").parts[0]!), ["a>b", "b>c"]);
  assert.deepEqual(lines(of("abc", "a>b", "b>c", "a>c!").parts[0]!), ["a>b", "a>c", "b>c"]);
});

test("what hangs together is drawn by itself, the largest first", () => {
  const { parts } = of("abcdefg", "a>b", "c>d", "d>e");
  assert.deepEqual(parts.map(names), [["c", "d", "e"], ["a", "b"]]);
});

test("a chain is one straight line, and a pair stands around what it waits for", () => {
  const chain = of("abc", "a>b", "b>c").parts[0]!;
  assert.deepEqual(chain.columns.flat().map(({ y }) => y), [40, 40, 40]);
  assert.equal(chain.height, 80);
  const pair = of("abc", "a>b", "a>c").parts[0]!;
  assert.deepEqual(pair.columns, [[{ id: "a", y: 88 }], [{ id: "b", y: 40 }, { id: "c", y: 136 }]]);
});

test("lines that need not cross do not", () => {
  const part = of("abcxyz", "a>z", "b>y", "c>x", "a>y", "b>x").parts[0]!;
  const y = new Map(part.columns.flat().map((one) => [one.id, one.y]));
  const crossing = part.lines.flatMap((one, i) => part.lines.slice(i + 1).filter((other) => (y.get(one.tie.from)! - y.get(other.tie.from)!) * (y.get(one.tie.to)! - y.get(other.tie.to)!) < 0));
  assert.deepEqual(crossing, []);
});

test("neither a circle nor a tie to something else stops it", () => {
  const { parts: [part] } = of("abc", "a>b", "b>c", "c>a", "a>a", "z>a", "a>z");
  assert.deepEqual(names(part!), ["a", "b", "c"]);
});

test("a hundred and fifty tasks are placed at once, and no card touches another", () => {
  const ids = Array.from({ length: 150 }, (_, i) => `t${i}`);
  // Looks like chance, but is the same each time.
  const some = (i: number, by: number) => ids[Math.floor(i * (i * by % 1))]!;
  const all = ids.flatMap((to, i): Tie[] => (i % 5 === 0 ? [] : [{ from: some(i, .618), to }, { from: some(i, .414), to }]));
  const began = performance.now();
  const { parts, loose } = draw(ids, all, SIZES);
  assert.ok(performance.now() - began < 1000);
  assert.equal(parts.flatMap(({ columns }) => columns.flat()).length + loose.length, 150);
  parts.forEach(apart);
});

test("each one comes as near to its wish as the others let it", () => {
  assert.deepEqual(settle([0, 100, 200], [96, 96, 96]), [0, 100, 200]);
  assert.deepEqual(settle([50, 50], [96, 96]), [2, 98]);
  assert.deepEqual(settle([100, 0], [20, 20]), [40, 60]);
});
