import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { circle, holding, MERGING, placed, reads, sentence, type Known, type Waits } from "../../mock/waits.ts";
import { outside, ownerSays, type Outside } from "../../src/ui/points.ts";
import type { Point, PointRead, StepKind } from "../../src/api/types.ts";

interface Listed { on: string; step?: StepKind; phase?: string; until?: Point }
interface Said { by: string; point: Point; yes: boolean; result: string; flag?: string; at: number; fresh?: boolean }
interface Cases {
  taps: { name: string; task: { result: string; flag?: string }; words: Said[]; point: Point; yes: boolean; sets: Point[]; overrules: string[] }[];
  phases: string[];
  titles: Record<string, string>;
  said: { name: string; task: { approved: boolean; result: string | null; flag?: string; dropped?: boolean }; words: Said[]; reads: Partial<Record<Point, PointRead>> }[];
  waiting: { name: string; step: string; waits: Listed[]; reads: Record<string, Partial<Record<Point, PointRead>>>; says: string | null }[];
  circles: { name: string; waits: Record<string, Listed[]>; circle: boolean }[];
}
const cases = JSON.parse(readFileSync(new URL("../../../contracts/waits/cases.json", import.meta.url), "utf8")) as Cases;
// The contract names "Review" in one circle, which stands for any later phase.
const heardAs = (words: Said[]) => words.map((w): Known["words"][number] => ({
  number: w.at, by: w.by === "owner" || w.by === "repository" ? w.by : "connector", name: w.by, point: w.point, reached: w.yes, resultId: w.result, fresh: w.fresh ?? true, ...(w.flag !== undefined && { flag: w.flag }),
}));
const wait = ({ on, step = "phase", phase = cases.phases[0]!, until = "merged" }: Listed): Waits =>
  placed([...cases.phases, "Review"], { on, step, until, ...(step === "phase" && { phase }) });

test("the mock reads what was said about a task as the Host does", () => {
  for (const { name, task, words, reads: expected } of cases.said) {
    const known: Known = {
      approved: task.approved, result: task.result ?? undefined, flag: task.flag, dropped: task.dropped ?? false,
      words: heardAs(words),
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

test("the page says before the tap what the owner's word sets and which no it overrules", () => {
  for (const { name, task: { result: resultId, flag }, words, point, yes, sets, overrules } of cases.taps) {
    // Done is no point of its own. It is the last one that the task has.
    const last = point === "done" ? outside(flag).at(-1)! : point as Outside;
    const means = ownerSays(heardAs(words), { resultId, flag }, last, yes);
    assert.deepEqual(means.sets, sets, name);
    assert.deepEqual(means.overrules.map((w) => `${w.name}: ${w.point}`), overrules, name);
  }
});
