import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxItem, PhaseStatus, TaskSummary } from "../../src/api/types.ts";
import { statesOf } from "../../src/frame/state.ts";

const task = (...statuses: PhaseStatus[]): TaskSummary => ({
  id: "t", projectId: "p", title: "T", workflow: "w", updatedAt: "2026-12-22T10:00:00Z",
  phases: statuses.map((status, i) => ({ id: `t-${i}`, name: `Phase ${i}`, status })),
  stage: "open", waits: [], waitedForBy: [],
});
const item = (kind: InboxItem["kind"], section: InboxItem["section"] = "needs_you"): InboxItem => ({
  id: kind, section, kind, title: "", detail: "", taskId: "t", project: "P", at: "2026-12-22T10:00:00Z",
});
const state = (of: TaskSummary, ...items: InboxItem[]) => statesOf([of], items).get("t");

test("a task needs the owner only if the Host's inbox says so, and shows the most urgent thing", () => {
  assert.equal(state(task("asks", "blocked"), item("approve_design"), item("question")), "question");
  assert.equal(state(task("working", "blocked"), item("approve_design")), "approve_design");
  assert.equal(state(task("done", "done"), item("branch")), "branch");
  assert.equal(state(task("result"), item("question", "waiting")), "waiting", "the page does not decide it by itself");
});

test("a task that needs nothing is working, waiting or done", () => {
  assert.equal(state(task("done", "working"), item("working", "working")), "working");
  assert.equal(state(task("asks", "blocked"), item("question", "waiting")), "waiting", "the Lead looks at it");
  assert.equal(state(task("done", "blocked")), "waiting");
  assert.equal(state({ ...task("done", "working"), stage: "dropped" }), "dropped", "whatever its phases still say");
  assert.equal(state(task("done", "done"), item("done", "settled"), item("lead_answered", "settled")), "done");
});
