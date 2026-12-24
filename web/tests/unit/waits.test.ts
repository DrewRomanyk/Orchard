import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { circle, holding, MERGING, placed, reads, sentence, type Known, type Waits } from "../../mock/waits.ts";
import type { Point, PointRead, StepKind } from "../../src/api/types.ts";

interface Listed { on: string; step?: StepKind; phase?: string; until?: Point }
interface Said { by: string; point: Point; yes: boolean; result: string; flag?: string; at: number; fresh?: boolean }
interface Cases {
  phases: string[];
  titles: Record<string, string>;
  said: { name: string; task: { approved: boolean; result: string | null; flag?: string; dropped?: boolean }; words: Said[]; reads: Partial<Record<Point, PointRead>> }[];
  waiting: { name: string; step: string; waits: Listed[]; reads: Record<string, Partial<Record<Point, PointRead>>>; says: string | null }[];
  circles: { name: string; waits: Record<string, Listed[]>; circle: boolean }[];
}
const cases = JSON.parse(readFileSync(new URL("../../../contracts/waits/cases.json", import.meta.url), "utf8")) as Cases;
// The contract names "Review" in one circle, which stands for any later phase.
const wait = ({ on, step = "phase", phase = cases.phases[0]!, until = "merged" }: Listed): Waits =>
  placed([...cases.phases, "Review"], { on, step, until, ...(step === "phase" && { phase }) });

test("the mock reads what was said about a task as the Host does", () => {
  for (const { name, task, words, reads: expected } of cases.said) {
    const known: Known = {
      approved: task.approved, result: task.result ?? undefined, flag: task.flag, dropped: task.dropped ?? false,
      words: words.map((w) => ({
        number: w.at, by: w.by === "owner" || w.by === "repository" ? w.by : "connector", name: w.by, point: w.point, reached: w.yes, resultId: w.result, fresh: w.fresh ?? true, ...(w.flag !== undefined && { flag: w.flag }),
      })),
    };
    for (const [point, now] of Object.entries(expected)) assert.equal(reads(known, point as Point), now, `${name}: ${point}`);
  }
});

test("a step that waits says so in the Host's words", () => {
  for (const { name, step, waits, reads: now, says } of cases.waiting) {
    const at = step === "designing" ? 0 : step === "merging" ? MERGING : cases.phases.indexOf(step) + 1;
    const title = at === 0 ? "Designing" : at === MERGING ? "Merging" : step;
    assert.equal(sentence(title, holding(waits.map(wait), at, (on, point) => now[on]![point]!), (id) => cases.titles[id]!), says ?? undefined, name);
  }
});

test("the mock finds the same circles as the Host", () => {
  for (const { name, waits, circle: closed } of cases.circles) {
    const all = new Map(Object.entries(waits).map(([id, list]) => [id, list.map(wait)]));
    assert.equal([...all.keys()].some((id) => circle(all, id) !== undefined), closed, name);
  }
});
