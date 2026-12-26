import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, Task } from "../../src/api/types.ts";
import { keyOf, nextIn, nowAt, placeIn, wayOf } from "../../src/ui/way.ts";

type Phase = { id: string; name: string; status: string; result?: { id: string } };
const phase = (id: string, status: string): Phase => ({ id, name: id[0]!.toUpperCase() + id.slice(1), status, ...(["result", "done"].includes(status) && { result: { id: `res-${id}` } }) });
/** A task whose design is approved, with these phases. */
const task = (phases: Phase[], more: object = {}) => ({
  id: "t", stage: "open", onlyReads: false, design: { latest: { number: 1 }, publication: { revision: 1 } }, plan: { merged: [] }, requests: [], phaseDetails: phases, ...more,
}) as unknown as Task;
const github = { upstream: { host: "github.com" } } as Project;
const now = (of: Task, project?: Project) => keyOf(nowAt(of, project));
const at = (of: Task, address: string, project?: Project) => {
  const { at, tab, log, phase } = placeIn(of, project, new URLSearchParams(address));
  return [keyOf(at), tab ?? (log ? "log" : ""), phase?.id];
};

test("a task is at one step, from its design to its merge", () => {
  const opened = { state: "opened", resultId: "res-review" };
  const done = [phase("build", "done"), phase("review", "done")];
  assert.equal(now(task([phase("build", "blocked")], { design: { latest: { number: 1 } } })), "design");
  assert.equal(now(task([phase("build", "working"), phase("review", "blocked")])), "phase-build");
  assert.equal(now(task([phase("build", "result"), phase("review", "blocked")])), "phase-build", "only the last result is about the whole task");
  assert.equal(now(task([phase("build", "done"), phase("review", "result")])), "ok");
  assert.equal(now(task([phase("build", "result"), phase("review", "left_out")])), "ok", "nobody does the last phase");
  assert.equal(now(task(done), github), "pull-request");
  assert.equal(now(task(done)), "merged", "without a place at GitHub there is nothing to send");
  assert.equal(now(task(done, { pullRequest: { state: "half", resultId: "res-review" } }), github), "pull-request");
  assert.equal(now(task(done, { pullRequest: opened }), github), "reviewers");
  assert.equal(now(task(done, { pullRequest: { ...opened, resultId: "res-before" } }), github), "pull-request", "the one there has an older result");
  assert.equal(now(task(done, { pullRequest: opened, plan: { merged: ["res-review"] } }), github), "merged");
  assert.equal(now(task(done, { onlyReads: true }), github), "ok", "what changed nothing goes nowhere");
});

test("the way has the task's own phases and only what follows them", () => {
  const words = (of: Task, project?: Project) => wayOf(of, project).map(({ word, is }) => `${word} ${is}`);
  const half = task([phase("build", "done"), phase("review", "result")]);
  assert.deepEqual(words(half, github), ["Design past", "Build past", "Review past", "Your OK now", "Pull request later", "Checks and reviewers later", "Merged later"]);
  assert.deepEqual(words(half), ["Design past", "Build past", "Review past", "Your OK now", "Merged later"]);
  assert.deepEqual(words(task([phase("read", "done")], { onlyReads: true }), github), ["Design past", "Read past", "Your OK past"]);
  assert.deepEqual(words(task([phase("build", "done"), phase("review", "left_out")], { stage: "done" })), ["Design past", "Build past", "Review left", "Your OK past", "Merged past"]);
  assert.deepEqual(nextIn(wayOf(half, github)).map(({ word }) => word), ["Pull request", "Checks and reviewers", "Merged"]);
});

test("every address that a task ever had leads to its place", () => {
  const of = task([phase("build", "done"), phase("review", "result")], { requests: [{ id: "q", phaseId: "build" }] });
  for (const [address, place] of [
    ["", ["ok", "", "review"]], ["phase=build", ["phase-build", "", "build"]], ["phase=review", ["ok", "", "review"]], ["phase=gone", ["ok", "", "review"]],
    ["question=q", ["phase-build", "", "build"]], ["phase=build&question=q&correct=1", ["phase-build", "", "build"]], ["question=gone", ["ok", "", "review"]],
    ...["show", "view", "beside"].flatMap((word) => [
      [`${word}=design`, ["design", "", "review"]], [`${word}=changes`, ["ok", "changes", "review"]], [`${word}=checks&phase=build`, ["phase-build", "checks", "build"]],
      [`${word}=log`, ["phase-review", "log", "review"]], [`${word}=overview`, ["ok", "", "review"]], [`${word}=nothing`, ["ok", "", "review"]],
    ] as const),
    ["show=ok", ["ok", "", "review"]], ["show=merged", ["merged", "", "review"]], ["send=one.1", ["pull-request", "", "review"]], ["text=1", ["ok", "", "review"]],
  ] as const) assert.deepEqual(at(of, address, github), place, address);
  assert.equal(at(task([phase("build", "done")], { pullRequest: { state: "opened", resultId: "res-build" } }), "send=one.1", github)[0], "reviewers");
});

test("a newer revision of the design comes first, unless the worker needs the owner", () => {
  const edit = { design: { latest: { number: 2 }, publication: { revision: 1 }, edit: {} } };
  for (const [status, place] of [["working", "design"], ["ready", "design"], ["asks", "phase-build"], ["result", "phase-build"], ["stopped", "phase-build"]] as const) {
    assert.equal(at(task([phase("build", status), phase("review", "blocked")], edit), "")[0], place, status);
  }
  assert.equal(at(task([phase("build", "working")], { ...edit, stage: "dropped" }), "")[0], "phase-build");
});
