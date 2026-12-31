// Guards nothing
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Phase, Task } from "../../src/api/types.ts";
import { tabWith, threadName } from "../../src/ui/phases.ts";
import { artifactPanel, designPanel, neighbour, numberOf, readOf, scopeOf, tabOf, withTab } from "../../src/ui/tabs.ts";

test("tabs belong to a task, a project or one other page", () => {
  assert.deepEqual([["tasks", "t1"], ["projects", "p1"], ["projects", "p1", "settings"], ["threads", "h1"], ["projects"]].map(scopeOf), ["tasks/t1", "projects/p1", "projects/p1", "threads/h1", "projects"]);
  assert.deepEqual([[], ["home"], ["inbox"], ["needs-you"]].map(scopeOf), ["home", "home", "home", "home"], "Home had other addresses before");
});

test("what is open already is not opened twice, and keeps its place", () => {
  const open = ["talk.t1.p1", "lead.pr1", "changes.t1.p1"];
  assert.deepEqual(withTab(open, "task.t1"), [...open, "task.t1"]);
  assert.deepEqual(withTab(open, "lead.pr1"), open);
  assert.deepEqual(withTab(open, "lead.pr1.task.t1"), ["talk.t1.p1", "lead.pr1.task.t1", "changes.t1.p1"], "the Lead is one, whatever it is asked about");
  assert.deepEqual(withTab(open, "changes.t1.p1.a41f09c"), ["talk.t1.p1", "lead.pr1", "changes.t1.p1.a41f09c"]);
  assert.deepEqual(withTab(open, "changes.t1.p2"), [...open, "changes.t1.p2"], "another phase changed other files");
});

test("each thing has a tab of its own, and one walks through decisions and workflows in one", () => {
  assert.equal(tabOf("phase.t1.p1.q1"), tabOf("phase.t2.p4"));
  assert.equal(tabOf(designPanel({ id: "t1" }, "design", 2)), tabOf(designPanel({ id: "t1" }, "design")));
  assert.notEqual(tabOf(designPanel({ id: "t1" }, "brief")), tabOf(designPanel({ id: "t1" }, "design")), "one reads the brief beside its design");
  assert.equal(tabOf("flow.engineering/ship-it.step.Build"), tabOf("flow.engineering/ship-it.phase.Rollout"), "one walks through a workflow in one tab");
  assert.notEqual(tabOf(artifactPanel("t1", "a1")), tabOf(artifactPanel("t1", "a2")));
  assert.notEqual(tabOf("thread.h1"), tabOf("thread.h2"));
  assert.deepEqual(readOf(artifactPanel("t1", "a1.b").slice("artifact.".length)), ["t1", "a1.b"], "the ID can have dots");
  assert.deepEqual(readOf("t1"), ["t1", ""]);
});

test("after a tab is closed the next one is seen, or else the one before", () => {
  assert.equal(neighbour(["a", "b", "c"], "b"), "c");
  assert.equal(neighbour(["a", "b", "c"], "c"), "b");
  assert.equal(neighbour(["a"], "a"), undefined);
});

const phase = (id: string, more: Partial<Phase> = {}) => ({ id, name: id[0]!.toUpperCase() + id.slice(1), status: "done", ...more }) as Phase;
const task = (phases: Phase[], more: Partial<Task> = {}) => ({ id: "t1", phaseDetails: phases, ...more }) as Task;

test("steps that share an agent are one tab with the name of their phase", () => {
  const build = { partOf: "Build", sharesAgent: true };
  const [plan, fix, check, look] = [phase("plan", build), phase("fix", build), phase("check", { partOf: "Build" }), phase("look", { partOf: "Look back", sharesAgent: true })];
  const all = task([plan, fix, check, look]);
  const key = (at: string) => tabWith(at, (id) => (id === "t1" ? all : undefined));
  assert.equal(key("talk.t1.fix"), key("talk.t1.plan"));
  assert.notEqual(key("talk.t1.check"), key("talk.t1.plan"));
  assert.deepEqual(withTab(["talk.t1.plan", "task.t1"], "talk.t1.fix", key), ["talk.t1.fix", "task.t1"]);
  assert.notEqual(key("talk.t2.fix"), key("talk.t2.plan"), "nobody knows that task yet");
  assert.deepEqual([plan, fix, check, look].map((one) => threadName(all, one)), ["Build", "Build", "Check", "Look back"]);
});

test("a flat list is called Build while it has one agent, and a reviewer goes by the step", () => {
  const [one, review, other] = [phase("implement"), phase("review", { review: true }), phase("verify")];
  assert.deepEqual([one, review].map((step) => threadName(task([one, review]), step)), ["Build", "Review"]);
  // A reviewer alone does not go by the name of what others build.
  assert.equal(threadName(task([review]), review), "Review");
  assert.deepEqual([one, other].map((step) => threadName(task([one, other]), step)), ["Implement", "Verify"]);
});

test("a pull request is called by its number", () => {
  assert.equal(numberOf("https://github.com/acme/web/pull/219"), "#219");
  for (const no of [undefined, "", "https://github.com/acme/web/pull/219/files", "https://github.com/acme/web/issues/219"]) assert.equal(numberOf(no), undefined);
});
