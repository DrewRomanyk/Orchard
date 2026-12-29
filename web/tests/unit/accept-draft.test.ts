// Guards tap: what is sent is what one sees
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AcceptSetting, Workflow } from "../../src/api/types.ts";
import { acceptWords, acceptsOf, draftOf, fits, placeWords, reviewed, standing, stateOf, suggestedOf, withChoice, type Draft } from "../../src/screens/acceptDraft.ts";

const phase = (name: string, more: Partial<Workflow["phases"][number]> = {}) => ({ name, purpose: "", proof: "", readOnly: false, skills: [], ...more });
const flow = (...phases: Workflow["phases"]): Workflow => ({ id: "f", name: "F", version: "1", description: "", fingerprint: "1", designTemplate: "", phases });
const build = phase("Build"), look = phase("Look", { readOnly: true }), review = phase("Review", { readOnly: true, review: true });
const lead = (phase: string, more: Partial<Draft[number]> = {}) => ({ phase, lead: true, review: false, untried: false, ...more });
const setting = (more: Partial<AcceptSetting> = {}): AcceptSetting =>
  ({ number: 1, workflow: "f", phases: acceptsOf(flow(build, review), [lead("Review", { review: true })], true), at: "", since: "same", changes: [], leadAccountId: "a", ...more });

test("a review can be a condition from its own phase on, until files change again", () => {
  assert.deepEqual(reviewed([look, review, look, build, look]), [false, true, true, false, false]);
});

test("nothing says that a result can go through untried except the owner's own tick, in a project without checks", () => {
  const f = flow(build, review);
  const needs = (draft: Draft, hasChecks: boolean) => acceptsOf(f, draft, hasChecks).map((one) => one.needs);
  assert.deepEqual(needs([lead("Build"), lead("Review", { review: true })], true), [["checks_passed"], ["checks_passed", "independent_review"]]);
  assert.deepEqual(needs([lead("Build")], false), [["checks_passed"], []]);
  assert.deepEqual(needs([lead("Build", { untried: true }), lead("Review", { review: true, untried: true })], false), [[], []]);
  // The project has got a check since.
  assert.deepEqual(needs([lead("Build", { untried: true })], true), [["checks_passed"], []]);
  // A condition that cannot hold is not left out, or the Lead could accept more than the owner chose.
  assert.deepEqual(acceptsOf(f, [lead("Build", { review: true })], true)[0], { phase: "Build", who: "owner", needs: [] });
  const suggests = flow(phase("Build", { accept: { by: "lead", needs: [] } }));
  assert.deepEqual(acceptsOf(suggests, suggestedOf(suggests), false), [{ phase: "Build", who: "lead_when_sure", needs: ["checks_passed"] }]);
});

test("what was sent is what one sees again", () => {
  const draft = withChoice([lead("Build")], lead("Review", { review: true }));
  const sent = acceptsOf(flow(build, review), draft, true);
  assert.deepEqual(acceptsOf(flow(build, review), draftOf(sent), true), sent);
  assert.equal(acceptWords(sent), "The Lead accepts Build if every check passed, and Review if every check passed and an independent review says that it is clear.");
  assert.equal(acceptWords(acceptsOf(flow(build, review), [lead("Build", { untried: true })], false)), "The Lead accepts Build, also if nothing was tried. You accept Review.");
  assert.equal(acceptWords([]), "You accept every result.");
  assert.equal(acceptWords(acceptsOf(flow(build, review), [lead("Build", { untried: true })], false), (name) => `“${name}”`), "The Lead accepts “Build”, also if nothing was tried. You accept “Review”.");
});

test("a setting counts for the text and the account that the owner saw, and until it ends", () => {
  const now = { accountId: "a" } as Parameters<typeof stateOf>[1];
  assert.equal(stateOf(setting(), now), "counts");
  assert.equal(stateOf(setting({ since: "changed" }), now), "changed");
  assert.equal(stateOf(setting({ endedAt: "x" }), now), "ended");
  assert.equal(stateOf(setting({ endedAt: "x", since: "changed" }), now), "ended");
  assert.equal(stateOf(setting({ leadAccountId: "b" }), now), "ended");
  assert.equal(stateOf(setting(), undefined), "ended");
  assert.equal(stateOf(setting({ phases: [{ phase: "Build", who: "owner", needs: [] }] }), now), "none");
  assert.equal(stateOf(undefined, now), "none");
  assert.deepEqual(standing([setting({ endedAt: "x" }), setting({ phases: [] }), setting({ leadAccountId: "b" })], now), []);
});

test("the same can be given again only if the phases are the same and a condition still can hold", () => {
  assert.ok(fits(flow(build, review), setting()));
  assert.ok(!fits(flow(build), setting()));
  assert.ok(!fits(flow(review, build), setting()));
  assert.ok(!fits(flow(build, phase("Review", { readOnly: true })), setting()));
});

test("where a text changed is said in words, and a name from a pack cannot pass for them", () => {
  const at = (...place: string[]) => placeWords({ place });
  assert.equal(at("workflow", "phases", "Review", "proof"), "Review, when it is done");
  assert.equal(at("workflow", "phases", "constructor"), "constructor");
  assert.equal(at("skills", "review", "text"), "The skill review");
  assert.equal(at("workflow", "phases", "order"), "the steps and their order");
  assert.equal(at("workflow", "phases", "Fix", "phase"), "Fix, which phase it belongs to");
  assert.equal(at("workflow", "phases", "Verify", "ownAgent"), "Verify, whether it gets a new agent");
  assert.equal(at("workflow"), "The workflow");
});
