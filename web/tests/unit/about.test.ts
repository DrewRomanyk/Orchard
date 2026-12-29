// Guards rights: what of somebody else's work never goes to the Lead
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Task } from "../../src/api/types.ts";
import { aboutPlace, aboutSays, canAskAbout, leadPanel, readLeadPanel, type Thing } from "../../src/screens/about.ts";

const all: Thing[] = [{ kind: "task", taskId: "t1" }, { kind: "question", taskId: "t1", id: "q1" }, { kind: "result", taskId: "t1", id: "r1" }, { kind: "artifact", taskId: "t1", id: "a1.b" }];
const task = {
  id: "t1", title: "Quiet hours", requests: [{ id: "q1", ask: "Ring louder?" }],
  phaseDetails: [{ name: "Design" }, { name: "Build", result: { id: "r1" } }], artifacts: [{ artifact: { id: "a1.b", kind: "Pull request", title: "Ring less" } }],
} as unknown as Task;

test("the address of the Lead's panel says what it was opened from, and an odd one opens it without", () => {
  for (const about of all) assert.deepEqual(readLeadPanel(leadPanel("p1", about).slice("lead.".length)), { project: "p1", about });
  assert.equal(leadPanel("p1"), "lead.p1");
  for (const odd of ["p1", "p1.", "p1.task", "p1.task.", "p1.task.t1.q1", "p1.question.t1", "p1.question.t1.", "p1.design.t1.x"]) assert.deepEqual(readLeadPanel(odd), { project: "p1" }, odd);
});

test("the words above a message name the thing, and nothing that is not there", () => {
  assert.deepEqual(all.map((about) => aboutSays(task, about)), ["Task: Quiet hours", "Question: Ring louder?", "Result of Build: Quiet hours", "Pull request: Ring less"]);
  for (const { kind } of all.slice(1)) assert.equal(aboutSays(task, { kind, taskId: "t1", id: "gone" }), undefined);
});

test("of a review of somebody else's copy only the task itself can go to the Lead", () => {
  const others = { ...task, review: { whose: "others_copy" } } as Task;
  assert.deepEqual(all.map((about) => aboutSays(others, about)), ["Task: Quiet hours", undefined, undefined, undefined]);
  assert.deepEqual(all.map(({ kind }) => canAskAbout(others, kind)), [true, false, false, false]);
});

test("the link in the conversation leads to the thing", () => {
  assert.deepEqual(all.map((about) => aboutPlace(about)[1]), [{}, { question: "q1" }, {}, { panel: "artifact.t1.a1.b" }]);
});
