import assert from "node:assert/strict";
import { test } from "node:test";
import type { Workflow } from "../../src/api/types.ts";
import { acceptsPanel, firstSentence, flowPanel, goesAgainFor, goesOnFrom, readAcceptsPanel, readFlowPanel, stepsOfFlow, type FlowPart } from "../../src/ui/flow.ts";

const step = (name: string, more: object = {}) => ({ name, purpose: "", proof: "", readOnly: false, skills: [], ...more });
const flow = (...phases: object[]) => ({ id: "own/ship", name: "Ship", phases }) as unknown as Workflow;

test("what is open of a workflow stands in the address, whatever its names hold", () => {
  for (const part of [{ is: "design" }, { is: "phase", name: "Build: 100% / all" }, { is: "step", name: "a:b.c?d&e" }] satisfies FlowPart[]) {
    assert.deepEqual(readFlowPanel(flowPanel("own/ship:1", part).slice("flow.".length)), { id: "own/ship:1", part });
  }
  assert.deepEqual(readAcceptsPanel(acceptsPanel("prj:1", "own/ship").slice("accepts.".length)), { project: "prj:1", workflow: "own/ship" });
  for (const odd of ["", "own", "own:step", "own:step:", "own:design:x", "own:all:x", "own:step:a:b", "%:design", ":design"]) assert.equal(readFlowPanel(odd), undefined, odd);
  for (const odd of ["", "prj", "prj:", ":own", "prj:own:x", "%:own"]) assert.equal(readAcceptsPanel(odd), undefined, odd);
});

test("a step names the one whose agent goes on with it", () => {
  const build = { partOf: "Build", sharesAgent: true };
  const all = stepsOfFlow(flow(step("Test", build), step("Verify", { partOf: "Build" }), step("Fix", build), step("Ship", { partOf: "Rollout", sharesAgent: true })));
  assert.deepEqual(all.map(({ phase, one }) => goesOnFrom(phase, one)?.step.name), [undefined, undefined, "Test", undefined]);
});

test("a failed check sends only the last step back that changes files", () => {
  const again = (...steps: object[]) => (steps as { name: string }[]).map(({ name }) => goesAgainFor(flow(...steps), name));
  assert.deepEqual(again(step("Reproduce"), step("Fix"), step("Verify", { readOnly: true })), ["end", "check", "end"]);
  assert.deepEqual(again(step("Build"), step("Review", { readOnly: true }), step("Ship", { optional: true })), ["check_unless_later", "end", "check"]);
  assert.deepEqual(again(step("Build"), step("Ship", { optional: true }), step("Tidy")), ["end", "end", "check"]);
});

test("a row has the first sentence of a description", () => {
  assert.equal(firstSentence("Add one behavior. Use Fix a bug when something is broken."), "Add one behavior.");
  assert.equal(firstSentence("Works with version 1.2 of node.js, e.g. for tools. Not for routine work."), "Works with version 1.2 of node.js, e.g. for tools.");
  assert.equal(firstSentence("Is it broken? Repair it."), "Is it broken?");
  assert.equal(firstSentence(" No dot at the end "), "No dot at the end");
});
