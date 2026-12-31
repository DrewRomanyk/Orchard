// Guards tap: what a tap on a wait sets, and which no it overrules
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cannotWait, circle, holding, invalid, MERGING, placed, reads, sentence, stands, starts, stepOf, type Known, type Sent, type Waits } from "../../mock/waits.ts";
import { counts, outside, ownerSays, type Outside } from "../../src/ui/points.ts";
import type { Point, PointRead, StepKind, Task } from "../../src/api/types.ts";

interface Listed { on: string; step?: StepKind; phase?: string; until?: Point }
interface Said { by: string; point: Point; yes: boolean; result: string; flag?: string; at: number; fresh?: boolean }
interface Cases {
  taps: { name: string; task: { result: string; flag?: string }; words: Said[]; point: Point; yes: boolean; sets: Point[]; overrules: string[] }[];
  phases: string[];
  titles: Record<string, string>;
  said: { name: string; task: { approved: boolean; result: string | null; flag?: string; dropped?: boolean }; words: Said[]; reads: Partial<Record<Point, PointRead>> }[];
  waiting: { name: string; step: string; waits: Listed[]; reads: Record<string, Partial<Record<Point, PointRead>>>; sent?: Record<string, Sent>; says: string | null }[];
  circles: { name: string; designs?: string[]; waits: Record<string, Listed[]>; circle: boolean }[];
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
    // What was merged stays behind it, also while the repository cannot be read, as after a restart.
    if (known.words.some((w) => w.point === "merged") && stands(known, "merged")) assert.equal(stepOf(known, cases.phases.length), undefined, name);
  }
  const words = [{ number: 1, by: "repository" as const, point: "merged" as const, reached: true, resultId: "r1", fresh: false }];
  assert.equal(reads({ approved: true, result: "r1", dropped: false, words }, "merged"), "unknown");
  assert.equal(stepOf({ approved: true, result: "r1", dropped: false, words }, 2), undefined);
  assert.equal(stepOf({ approved: true, result: "r1", dropped: false, words: [] }, 2), MERGING);
});

test("the mock refuses a list with the words of the Host before it compares anything", () => {
  const build = { on: "a", step: "phase", phase: "Build", until: "merged" } as const;
  assert.equal(invalid(["Build"], "new-charts", [build, { on: "a", step: "merging", until: "done" }]), undefined);
  assert.equal(invalid(["Build"], "-new", []), "The name of a flag has letters, digits, dots, slashes, hyphens and underscores.");
  assert.equal(invalid(["Build"], "a b", []), "The name of a flag has letters, digits, dots, slashes, hyphens and underscores.");
  assert.equal(invalid(["Build"], undefined, [{ ...build, step: "designing" }]), "Name the phase that waits, and only for a phase.");
  assert.equal(invalid(["Build"], undefined, [{ on: "a", step: "phase", until: "merged" }]), "Name the phase that waits, and only for a phase.");
  assert.equal(invalid(["Build"], undefined, [{ ...build, phase: "Ship" }]), "This task has no phase with the name Ship.");
  assert.equal(invalid(["Build"], undefined, [{ ...build, why: "x".repeat(301) }]), "The reason is longer than 300 characters.");
  assert.equal(invalid(["Build"], undefined, Array.from({ length: 21 }, () => build)), "A task has at most 20 waits.");
});

test("a step that waits says so in the Host's words", () => {
  for (const { name, step, waits, reads: now, sent, says } of cases.waiting) {
    const at = step === "designing" ? 0 : step === "merging" ? MERGING : cases.phases.indexOf(step) + 1;
    const title = at === 0 ? "Writing the brief" : at === MERGING ? "Merging" : step;
    assert.equal(sentence(title, holding(waits.map(wait), at, (on, point) => now[on]![point]!), (id) => cases.titles[id]!, ({ on }) => sent?.[on]), says ?? undefined, name);
  }
});

// The sentences are the ones of `a_step_says_when_it_starts_by_itself` in crates/core/src/wait.rs.
test("a step says when it starts by itself in the Host's words", () => {
  const until = (on: string): Waits => ({ step: 1, on, until: "merged" });
  const both: Parameters<typeof starts>[3] = [[until("A"), "not_yet"], [until("B"), "unknown"]];
  const title = (id: string) => id;
  assert.equal(starts("Build", "Codex", undefined, [], ["Verify"], title), "Build starts by itself with Codex. Then Verify does too, as soon as it can.");
  assert.equal(starts("Build", "Codex", undefined, [], ["Verify", "Review"], title), "Build starts by itself with Codex. Then Verify and Review do too, each as soon as it can.");
  assert.equal(starts("Verify", "Codex", undefined, [], [], title), "Verify starts by itself with Codex.");
  assert.equal(starts("Verify", "Codex", undefined, both, [], title), "Verify starts by itself with Codex once “A” and “B” are merged.");
  assert.equal(starts("Verify", "Codex", "Implement", both.slice(0, 1), [], title), "Verify starts by itself with Codex once Implement is accepted and “A” is merged.");
});

test("the mock finds the same circles as the Host", () => {
  for (const { name, designs = [], waits, circle: closed } of cases.circles) {
    const all = new Map(Object.entries(waits).map(([id, list]) => [id, list.map(wait)]));
    assert.equal([...all.keys()].some((id) => circle(all, id, (one) => (designs.includes(one) ? 1 : 0)) !== undefined), closed, name);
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

test("all owners speak with one voice, and a no of theirs outlasts a later yes of anybody else", () => {
  const said = (at: number, by: string, name: string, yes: boolean) => ({ ...heardAs([{ by, point: "merged", yes, result: "r1", at }])[0]!, name });
  const about = { resultId: "r1", flag: undefined };
  assert.equal(counts([said(1, "owner", "Sam", false), said(2, "owner", "Kim", true)], about, "merged"), "reached");
  assert.equal(counts([said(1, "owner", "Sam", true), said(2, "owner", "Kim", false)], about, "merged"), "not_yet");
  assert.equal(counts([said(1, "owner", "Sam", false), said(2, "repository", "", true)], about, "merged"), "not_yet");
});

test("the mock says of each task that cannot be waited for what the Host would answer", () => {
  const task = (id: string, onlyReads = false) => ({ id, title: id.toUpperCase(), onlyReads, plan: { waits: [] }, phaseDetails: [{ name: "Build" }] }) as unknown as Task;
  const tasks = [task("own"), task("there"), task("circle"), task("reads", true), task("free")];
  const until = (on: string, point: Point): Waits => ({ on, step: 1, until: point });
  const all = new Map([["own", [until("there", "merged")]], ["circle", [until("own", "merged")]]]);
  const said = new Map(cannotWait(tasks[0]!, 1, tasks.slice(1), all, tasks).map(({ taskId, why }) => [taskId, why]));
  assert.deepEqual([...said.keys()], ["there", "circle"]);
  assert.equal(said.get("there"), "This task waits for it already.");
  assert.equal(said.get("circle"), "It waits for this task, so both would wait for ever.");
  // A chain names who is between.
  const chain = new Map(all).set("circle", [until("there", "merged")]).set("there", [until("own", "merged")]).set("own", []);
  assert.deepEqual(cannotWait(tasks[0]!, 1, [tasks[2]!], chain, tasks), [{ taskId: "circle", why: "It waits for “THERE”, which waits for this task. So all would wait for ever." }]);
  // Only what is accepted counts of a task that only reads.
  all.set("own", [until("reads", "accepted")]);
  assert.deepEqual(cannotWait(tasks[0]!, 1, [tasks[3]!], all, tasks).map(({ taskId }) => taskId), ["reads"]);
});
