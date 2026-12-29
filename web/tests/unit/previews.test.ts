// Guards nothing
import assert from "node:assert/strict";
import test from "node:test";
import type { StartPreview } from "../../src/api/types.ts";
import { Previews } from "../../mock/previews.ts";
import { Mock } from "../../mock/server.ts";

/** What the page would send for the result of the story, and what differs in it. */
function tap(previews: Previews, { mock = new Mock(), ...more }: Partial<StartPreview> & { mock?: Mock } = {}) {
  const [phase, task] = mock.phase("t-late-build");
  const project = mock.project(task.projectId);
  const { id, commit } = phase.result!;
  return previews.start(phase, task, project, { requestId: "tap-1", resultId: id, commit, howToTry: project.howToTry!, ...more });
}

test("the mock refuses to try what the Host refuses, in its words", () => {
  const gone = "This result does not wait for you any more.";
  const other = "The project has another command for this now.";
  const said = (more: Parameters<typeof tap>[1]) => tap(new Previews(), more);
  assert.deepEqual(said({ newest: "one" }), ["outdated", "Another result was tried since."]);
  assert.deepEqual(said({ resultId: "other" }), ["outdated", gone]);
  assert.deepEqual(said({ commit: "0".repeat(40) }), ["outdated", gone]);
  assert.deepEqual(said({ howToTry: { command: ["npm", "start"], opens: "/" } }), ["outdated", other]);
  const mock = new Mock();
  mock.phase("t-late-build")[0].result!.decision = { kind: "accepted", by: "Drew", at: "2026-12-21T09:00:00Z" };
  assert.deepEqual(said({ mock }), ["outdated", gone]);

  const previews = new Previews();
  assert.equal(tap(previews), undefined);
  assert.equal(previews.one?.state, "starting");
  assert.equal(tap(previews), undefined, "the same tap finds it");
  assert.deepEqual(tap(previews, { commit: "0" }), ["invalid", "This was already sent with something else in it. Reload the page and try again."]);
  assert.deepEqual(tap(previews, { requestId: "tap-2" }), ["blocked", `A result of "${previews.one!.title}" in Orchard is open already. Stop that one first.`]);
  assert.deepEqual(previews.stop("other"), ["not_found", "Orchard has no such page to stop."]);
  assert.equal(previews.stop("tap-1"), undefined);
  previews.is("ended");
  assert.deepEqual(tap(previews, { requestId: "tap-2" }), ["outdated", "Another result was tried since."]);
  assert.equal(tap(previews, { requestId: "tap-2", newest: "tap-1" }), undefined);
});

test("only what runs can open, so a test that did not wait for its tap says so itself", () => {
  const previews = new Previews();
  assert.throws(() => previews.is("open"), /Nothing runs that could be open/);
  tap(previews);
  previews.is("open");
  assert.equal(previews.one?.state, "open");
  previews.is("ended");
  assert.throws(() => previews.is("open"), /Nothing runs that could be open/);
  assert.equal(previews.one?.state, "ended");
});
