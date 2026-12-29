// Guards nothing
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Workflow } from "../../src/api/types.ts";
import { acceptsPanel, agentOf, firstSentence, flowPanel, goesAgainFor, readAcceptsPanel, readFlowPanel, stepsOfFlow, type FlowPart } from "../../src/ui/flow.ts";

const step = (name: string, more: object = {}) => ({ name, purpose: "", proof: "", readOnly: false, skills: [], ...more });
const flow = (...phases: object[]) => ({ id: "own/ship", name: "Ship", phases }) as unknown as Workflow;
/** The same with parts that the owner can leave out. The Host names each part, and says it of every step of such a phase too. */
const leaves = (optional: Record<string, "phase" | "step">, ...phases: object[]): Workflow => {
  const parts = Object.entries(optional).map(([name, part]) => ({ part, name, on: false, worth: "", may: "" }));
  return { ...flow(...(phases as { name: string; partOf?: string }[]).map((one) => (one.name in optional || one.partOf! in optional ? { ...one, optional: true } : one))), optional: parts } as unknown as Workflow;
};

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
  assert.deepEqual(all.map(({ phase, one }) => agentOf(phase, one).from?.step.name), [undefined, undefined, "Test", undefined]);
});

test("a step that can be left out is never the only one to name for an agent", () => {
  const build = { partOf: "Build", sharesAgent: true };
  const agents = (of: Workflow) => stepsOfFlow(of).map(({ phase, one }) => { const { from, maybe } = agentOf(phase, one); return from?.step.name ?? maybe?.map(({ step }) => step.name); });
  assert.deepEqual(agents(leaves({ Align: "step" }, step("Align", build), step("Implement", build), step("Tidy", build))), [undefined, ["Align"], "Implement"]);
  assert.deepEqual(agents(leaves({ Tidy: "step" }, step("Implement", build), step("Tidy", build), step("Fix", build))), [undefined, "Implement", "Implement"]);
  // All of an optional phase is there, or nothing.
  assert.deepEqual(agents(leaves({ Build: "phase" }, step("Implement", build), step("Fix", build))), [undefined, "Implement"]);
});

test("a failed check sends only the last step back that changes files", () => {
  const again = (...steps: object[]) => (steps as { name: string }[]).map(({ name }) => goesAgainFor(flow(...steps), name));
  assert.deepEqual(again(step("Reproduce"), step("Fix"), step("Verify", { readOnly: true })), ["end", "check", "end"]);
  assert.deepEqual(again(step("Build"), step("Review", { readOnly: true }), step("Verify", { readOnly: true })), ["check", "end", "end"]);
  const told = (of: Workflow) => of.phases.map(({ name }) => goesAgainFor(of, name));
  assert.deepEqual(told(leaves({ Ship: "step" }, step("Build"), step("Review", { readOnly: true }), step("Ship"))), ["check_unless_later", "end", "check"]);
  assert.deepEqual(told(leaves({ Ship: "step" }, step("Build"), step("Ship"), step("Tidy"))), ["end", "end", "check"]);
  // The second step of an optional phase is always there with the first.
  const rollout = { partOf: "Rollout" };
  assert.deepEqual(told(leaves({ Rollout: "phase" }, step("Build"), step("Flag", rollout), step("Switch", rollout))), ["check_unless_later", "end", "check"]);
  assert.deepEqual(told(leaves({ Rollout: "phase", Switch: "step" }, step("Build"), step("Flag", rollout), step("Switch", rollout))), ["check_unless_later", "check_unless_later", "check"]);
  assert.deepEqual(told(flow(step("Draft", { readOnly: true, designs: true }), step("Build"))), ["never", "check"], "the owner’s yes to the design comes after it");
  assert.equal(goesAgainFor({ ...flow(step("Review", { readOnly: true })), id: "orchard/review-a-pull-request" }, "Review"), "never");
});

test("a row has the first sentence of a description", () => {
  assert.equal(firstSentence("Add one behavior. Use Fix a bug when something is broken."), "Add one behavior.");
  assert.equal(firstSentence("Works with version 1.2 of node.js, e.g. for tools. Not for routine work."), "Works with version 1.2 of node.js, e.g. for tools.");
  assert.equal(firstSentence("Is it broken? Repair it."), "Is it broken?");
  assert.equal(firstSentence(" No dot at the end "), "No dot at the end");
});
