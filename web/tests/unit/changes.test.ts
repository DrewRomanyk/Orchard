// Guards tap: which change of a task the page shows and a tap is about
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Id, InboxItem, LeftOut, Phase, SentPullRequest, Task, TaskChange } from "../../src/api/types.ts";
import { changeIn, changeNow, changesNeeding, mergedSay, ofChange, ofPull, ofStep, openedFor, stepIn, whoAccepts, wholeOf } from "../../src/ui/changes.ts";
import { phasesOf, pullsOf } from "../../src/ui/phases.ts";

const phase = (id: string, status: string, more: object = {}) => ({ id, name: id.split("-")[0]!, status, ...(["result", "done"].includes(status) && { result: { id: `res-${id}` } }), ...more }) as unknown as Phase;
const pull = (artifactId: string, resultId: string, number: number) => ({ state: "opened", artifactId, resultId, number }) as SentPullRequest;
const change = (id: Id, state: TaskChange["state"], more: Partial<TaskChange> = {}): TaskChange => ({ id, title: `The ${id}`, state, stage: "open", says: "", phaseIds: [`Build-${id}`, `Review-${id}`], ...more });
const artifact = (id: string) => ({ linkId: `l-${id}`, artifact: { id, title: id, icon: id.startsWith("pull") ? "pull_request" : "ticket" } });

/** One merged, one that waits for the owner on top of it, and one that has not begun. */
const task = (more: object = {}) => ({
  id: "t", stage: "open", onlyReads: false, design: { latest: { number: 1 }, publication: { revision: 1 } }, plan: { merged: ["res-Build-data"], words: [] }, rollouts: [],
  phases: [phase("Design", "done"), phase("Build-data", "done"), phase("Build-page", "result"), phase("Build-watch", "blocked")],
  phaseDetails: [phase("Design", "done", { designs: true }), phase("Build-data", "done"), phase("Build-page", "result"), phase("Build-watch", "blocked")],
  requests: [{ id: "q-page", phaseId: "Build-page" }, { id: "q-design", phaseId: "Design" }],
  artifacts: ["pull-data", "pull-page", "ticket"].map(artifact),
  offSteps: [{ id: "Review-page", name: "Review", after: 3, changeId: "page" }, { id: "Review-data", name: "Review", after: 2, changeId: "data" }],
  changes: [
    change("data", "merged", { stage: "done", pullRequest: pull("pull-data", "res-Build-data", 7) }),
    change("page", "yours", { pullRequest: pull("pull-page", "res-Build-page", 8), standsOn: "data", leftOut: { id: "l-1" } as LeftOut }),
    change("watch", "waits"),
  ],
  changesMerged: { merged: 1, of: 3 }, ...more,
}) as unknown as Task;
const names = (all: { id: Id }[]) => all.map(({ id }) => id);

test("the parts of the page get one change as if it were the only one of its task", () => {
  const whole = task();
  const page = ofChange(whole, "page");
  assert.deepEqual(names(page.phaseDetails), ["Design", "Build-page"], "the design is about all of them");
  assert.deepEqual(names(page.phases), ["Design", "Build-page"]);
  assert.deepEqual(names(page.requests), ["q-page", "q-design"]);
  assert.deepEqual([page.pullRequest?.number, page.leftOut?.id, page.stage], [8, "l-1", "open"]);
  assert.deepEqual(page.offSteps, [{ id: "Review-page", name: "Review", after: 2, changeId: "page" }], "its place is one among its own steps");
  assert.deepEqual(page.artifacts.map(({ artifact }) => artifact.id), ["pull-page", "ticket"], "the pull request of another change is not its own");
  assert.equal(page.changes, undefined, "so nothing in it is told twice");
  assert.equal(wholeOf(page), whole);
  assert.equal(ofChange(whole, "data").stage, "done");
  assert.equal(ofChange(whole, "watch").pullRequest, undefined);
  const asRead = { ...whole, changes: [change("watch", "waits", { stage: "on_its_way" })] };
  assert.equal(ofChange(asRead, "watch").stage, "on_its_way", "the Host gives the stage");
  assert.equal(ofChange({ ...whole, stage: "dropped" }, "data").stage, "dropped");
  const words = phasesOf(page, { upstream: { host: "github.com" } } as never).find(({ part }) => part === "build")!.steps.map(({ word, says }) => `${word} ${says ?? ""}`);
  assert.ok(words.includes("Pull request #8") && !words.some((word) => word.includes("#7")), words.join(", "));
});

test("a task with one change stays as it is", () => {
  const one = task({ changes: undefined });
  for (const same of [ofChange(one, "t-1"), ofStep(one, "Build-data"), ofPull(one, "pull-data"), ofChange(one, undefined), wholeOf(one)]) assert.equal(same, one);
  assert.equal(stepIn(one, phase("Build-data", "done")), "Build");
  assert.equal(changeNow(one, new Set()), undefined);
  assert.equal(changeIn(one, new URLSearchParams("change=data")), undefined);
});

test("a change is found by its step, its pull request and by what an address names", () => {
  const whole = task();
  assert.equal(ofStep(whole, "Build-page").change?.id, "page");
  assert.equal(ofStep(whole, "Design").change, undefined, "a step of the design is of none");
  assert.equal(ofPull(whole, "pull-data").change?.id, "data");
  assert.equal(stepIn(whole, phase("Build-page", "result")), "Build of “The page”");
  const at = (query: string) => changeIn(whole, new URLSearchParams(query));
  assert.deepEqual([at("change=watch"), at("phase=Build-data"), at("question=q-page"), at("change=gone"), at("phase=Design"), at("")], ["watch", "data", "page", undefined, undefined, undefined]);
  assert.equal(at("change=gone&phase=Build-data"), "data", "one that is gone hides nothing");
  assert.deepEqual([...openedFor(whole)], ["pull-data", "pull-page"]);
  assert.deepEqual(pullsOf(whole), [], "no pull request of Orchard's own stands as somebody else's");
});

test("the page is about the change that needs the owner, and stays there until it needs them no more", () => {
  const { changes } = task();
  const at = (states: TaskChange["state"][], needs: Id[] = [], was?: Id) => changeNow({ changes: changes!.map((one, i) => ({ ...one, state: states[i]! })) }, new Set(needs), was);
  assert.equal(at(["merged", "yours", "waits"]), "page");
  assert.equal(at(["waits", "working", "waits"]), "page", "what the agent works on comes before what waits");
  assert.equal(at(["working", "yours", "waits"], ["watch"]), "watch", "what the inbox says comes first");
  assert.equal(at(["yours", "yours", "yours"], ["data", "page"], "page"), "page");
  assert.equal(at(["yours", "yours", "yours"], ["data"], "page"), "data");
  assert.equal(at(["merged", "accepted", "waits"]), "page");
  assert.equal(at(["merged", "merged", "out"]), "page", "the last one that was merged");
  assert.equal(changeNow({ changes: changes!.map((one) => ({ ...one, state: "merged", ...(one.id === "watch" && { out: true }) })) }, new Set()), "page", "and not one that the design left out");
  assert.equal(at(["out", "out", "out"]), "data");
});

test("only what waits for the owner makes a change need them", () => {
  const item = (section: string, changeId?: Id) => ({ section, changeId }) as InboxItem;
  assert.deepEqual([...changesNeeding([item("needs_you", "page"), item("working", "data"), item("needs_you")])], ["page"]);
  assert.equal(mergedSay({ merged: 1, of: 3 }), "1 of 3 merged");
});

test("a step leads to the next of that change, even when a step of the other has the same name", () => {
  const here = task({ checksTogether: ["Build", "Review"] });
  const pending = ["Build-page", "Review-page", "Build-watch", "Review-watch"].map((id) => phase(id, "ready"));
  const checks = [{ name: "Tests", command: ["test"] }];
  const all = names(pending);
  const shown = whoAccepts(here, pending, all, checks);
  assert.deepEqual(shown.filter((s) => s.byChecks).map((s) => s.name), ["Build of “The page”", "Build of “The watch”"]);
  const fewer = whoAccepts(here, pending, all.slice(1), checks);
  assert.deepEqual(fewer.filter((s) => s.byChecks).map((s) => s.name), ["Build of “The watch”"]);
  here.leadByHand = ["Build-watch"];
  const lead = whoAccepts(here, pending, ["Review-page", "Review-watch"], checks);
  assert.deepEqual(lead.filter((s) => s.byLead).map((s) => s.name), ["Build of “The watch”"]);
});
