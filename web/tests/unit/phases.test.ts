// Guards tap: whose agent goes on after a start, and with which model
import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxItem, Phase, Project, Run, Task, Workflow } from "../../src/api/types.ts";
import { asksAt, isReviewer, lastOfAgent, phasesInShort, phasesOf, phasesOfFlow, wayInShort, type StepAhead } from "../../src/ui/phases.ts";

const run = (startedAt: string) => ({ generation: 1, accountId: "a", startedAt });
const phase = (id: string, status: string, more: object = {}) => ({ id, name: id[0]!.toUpperCase() + id.slice(1), status, ...(["result", "done"].includes(status) && { result: { id: `res-${id}` } }), ...more }) as unknown as Phase;
const task = (phases: Phase[], more: object = {}) => ({
  id: "t", stage: "open", onlyReads: false, design: { latest: { number: 2 }, publication: { revision: 2 } }, plan: { merged: [], words: [] }, requests: [], phaseDetails: phases, artifacts: [], rollouts: [], ...more,
}) as unknown as Task;
const github = { upstream: { host: "github.com" } } as Project;
const flag = (id: string, title: string, reached: boolean[]) => ({ linkId: `l-${id}`, artifact: { id, title, icon: "flag", state: "known", steps: reached.map((is, i) => ({ title: `Step ${i + 1}`, reached: is })) } });
const says = (of: Task, project?: Project) => phasesOf(of, project).map(({ word, steps }) => `${word}: ${steps.map((step) => `${step.word}${step.says ? ` ${step.says}` : ""} ${step.is}`).join(", ")}`);

test("a task has only the phases that it needs", () => {
  const work = [phase("implement", "working"), phase("review", "blocked")];
  assert.deepEqual(says(task(work)), ["Brief: Written r2 past, Approved r2 past", "Build: Implement now, Review later, Your OK later, Merged later"]);
  assert.deepEqual(says(task(work, { design: { latest: { number: 1 } } })), ["Brief: Written r1 past, Your yes now", "Build: Implement later, Review later, Your OK later, Merged later"]);
  assert.deepEqual(says(task(work, { design: { latest: { number: 3 }, publication: { revision: 2 }, edit: {} } }))[0], "Brief: Written r3 past, Approved r2 past, Your next yes now");
  assert.deepEqual(says(task([phase("look", "working")], { onlyReads: true, review: {} })), ["Review: Look now, Your OK later"], "a review of somebody else's change has no design to work out");
});

test("a pull request is one step until it is merged, with its number", () => {
  const done = [phase("implement", "done")];
  const build = (more: object) => says(task(done, more), github)[1];
  assert.equal(build({}), "Build: Implement past, Your OK past, Pull request now, Merged later");
  assert.equal(build({ pullRequest: { state: "opened", resultId: "res-implement", number: 7 } }), "Build: Implement past, Your OK past, Pull request #7 now, Merged later");
  assert.equal(build({ pullRequest: { state: "opened", resultId: "res-implement", number: 7 }, plan: { merged: ["res-implement"], words: [] } }), "Build: Implement past, Your OK past, Pull request #7 past, Merged past");
});

test("the rollout has the steps that the flag reports, and without one only what somebody said", () => {
  const work = [phase("implement", "done")];
  const rollout = (more: object) => says(task(work, more)).at(-1);
  assert.equal(rollout({ artifacts: [flag("f", "New timer", [true, false, false])] }), "Rollout: Step 1 past, Step 2 now, Step 3 later");
  assert.equal(rollout({ artifacts: [flag("f", "New timer", [false, false])] }), "Rollout: Step 1 later, Step 2 later", "nothing is at work on a flag that is off");
  assert.equal(rollout({ artifacts: [flag("f", "One", [true]), flag("g", "Two", [false])] }), "Rollout: One: Step 1 past, Two: Step 1 later");
  assert.equal(rollout({ plan: { merged: [], words: [], flag: "timer" } }), "Rollout: On for some people later, On for everyone later");
  const [one] = [flag("f", "New timer", [true, true])];
  const not = (state: string) => rollout({ artifacts: [{ ...one, artifact: { ...one.artifact, state } }] });
  assert.equal(not("gone"), "Rollout: New timer Gone left", "what was read of it once is not how it is");
  assert.equal(not("unknown"), "Rollout: Step 1 past, Step 2 past, New timer Cannot be read now now");
  assert.equal(not("new"), "Rollout: New timer Not read yet now");
  assert.equal(phasesOf(task(work), undefined).length, 2, "without a flag there is no rollout");
});

test("a flag that Orchard moves has the steps of its schedule", () => {
  const work = [phase("implement", "done")];
  const rollout = (more: object) => says(task(work, more)).at(-1);
  const step = (share: string, is?: string) => ({ share, lasts: "1 day", ...(is && { is }) });
  const moved = { id: "o", artifactId: "f", flag: "menu", state: "opens", steps: [step("10%", "over"), step("50%", "now"), step("100%", "next")] };
  assert.equal(rollout({ rollouts: [moved], artifacts: [flag("f", "menu", [true])] }), "Rollout: 10% past, 50% now, 100% later", "and not those of the flag beside them");
  assert.equal(rollout({ rolloutPlans: { plans: [{ flag: "menu", steps: [step("10%"), step("100%")] }] } }), "Rollout: 10% later, 100% later");
  assert.equal(rollout({ rollouts: [{ ...moved, state: "left" }], artifacts: [flag("f", "menu", [true])] }), "Rollout: Step 1 past", "the owner moves it now");
  assert.equal(rollout({ rollouts: [{ ...moved, state: "left" }], rolloutPlans: { plans: [{ flag: "menu", steps: [step("10%")] }] }, artifacts: [flag("f", "menu", [true])] }), "Rollout: Step 1 past", "also while its schedule can get another yes");
  const opens = (state: string) => phasesOf(task(work, { rollouts: [{ ...moved, state }] }), undefined).at(-1)!.steps.map(({ opens }) => opens ?? false);
  assert.deepEqual(opens("opens"), [false, true, false]);
  assert.deepEqual(opens("stands"), [false, false, false]);
  assert.equal(asksAt(task(work, { rollouts: [moved] }), { kind: "rollout" } as InboxItem), "rollout");
});

test("a phase offers the last conversation that is no reviewer's", () => {
  const talk = (of: Task) => phasesOf(of, undefined).find(({ part }) => part === "build")?.talk?.id;
  const work = [phase("implement", "done", { run: run("2026-12-21T09:00:00Z") }), phase("verify", "done", { run: run("2026-12-21T10:00:00Z") }), phase("review", "working", { review: true, run: run("2026-12-21T11:00:00Z") })];
  assert.equal(talk(task(work)), "verify");
  assert.equal(talk(task([phase("implement", "ready")])), undefined);
  assert.equal(isReviewer(task(work), work[2]!), true);
  assert.equal(talk(task(work, { review: {} })), "review", "there the review is the work of the task");
});

const build = { partOf: "Build", sharesAgent: true };
const ends = { partOf: "Look back", sharesAgent: true };

test("the workflow says which steps are one phase, and what follows it ends the last one", () => {
  const work = task([phase("reproduce", "done", build), phase("fix", "working", build), phase("verify", "blocked", { partOf: "Build" }), phase("write", "blocked", ends)]);
  assert.deepEqual(says(work, github).slice(1), ["Build: Reproduce past, Fix now, Verify later", "Look back: Write later, Your OK later, Pull request later, Merged later"]);
  const all = phasesOf({ ...work, plan: { ...work.plan, flag: "timer" } } as Task, github);
  assert.deepEqual(all.map(({ part }) => part), ["design", "build", "build", "rollout"]);
  assert.equal(new Set(all.map(({ key }) => key)).size, all.length, "each has a key of its own, whatever its name is");
  assert.deepEqual(says(task([phase("look", "working", { partOf: "Look" })], { onlyReads: true, review: {} })), ["Look: Look now, Your OK later"], "its own name counts, also for a review");
});

test("the flag's schedule follows the work in Rollout even when another phase comes last", () => {
  const work = task([
    phase("prepare", "done", { partOf: "ROLLOUT", run: run("2026-12-21T09:00:00Z") }),
    phase("write", "working", ends),
  ], { rolloutPlans: { plans: [{ flag: "timer", steps: [{ share: "10%" }, { share: "100%" }] }] } });
  const phases = phasesOf(work, github);
  assert.deepEqual(phases.map(({ word }) => word), ["Brief", "ROLLOUT", "Look back"]);
  assert.equal(phases[1]!.talk?.id, "prepare");
  assert.deepEqual(says(work, github).slice(1), [
    "ROLLOUT: Prepare past, 10% later, 100% later",
    "Look back: Write now, Your OK later, Pull request later, Merged later",
  ]);
});

test("a phase has the conversation of its agent, and only the steps of that agent go on in it", () => {
  const work = [
    phase("reproduce", "done", { ...build, run: run("2026-12-21T09:00:00Z") }), phase("fix", "done", { ...build, run: run("2026-12-21T10:00:00Z") }),
    phase("verify", "done", { partOf: "Build", run: run("2026-12-21T11:00:00Z") }), phase("tidy", "ready", build), phase("write", "blocked", ends),
  ];
  const of = task(work);
  assert.deepEqual(phasesOf(of, undefined).map(({ talk }) => talk?.id), [undefined, "fix", undefined]);
});

test("the run whose agent goes on is the one that the Host names, also an older one of another step", () => {
  const [first, second] = [{ ...run("2026-12-21T09:00:00Z"), generation: 1 }, { ...run("2026-12-21T10:00:00Z"), generation: 2 }] as [Run, Run];
  const work = [phase("reproduce", "done", { ...build, run: second, history: [first] }), phase("fix", "stopped", { ...build, run: run("2026-12-21T11:00:00Z") })];
  const last = (sameAgent?: Phase["sameAgent"]) => lastOfAgent(task(work), { ...work[1]!, ...(sameAgent && { sameAgent }) });
  assert.deepEqual(last({ phaseId: "reproduce", generation: 1 }), { ...first, model: undefined });
  assert.deepEqual(last({ phaseId: "reproduce", generation: 2, model: "opus" }), { ...second, model: "opus" });
  assert.equal(last(), undefined, "a new one begins, whoever worked before");
});

test("what the inbox names is one step of the timeline", () => {
  const of = task([phase("implement", "done"), phase("review", "result")], { pullRequest: { artifactId: "pr" }, artifacts: [flag("f", "Flag", [true])] });
  const at = (item: object) => asksAt(of, item as InboxItem);
  assert.equal(at({ kind: "approve_design" }), "design");
  assert.equal(at({ kind: "question", phaseId: "implement" }), "phase-implement");
  assert.equal(at({ kind: "result", phaseId: "review" }), "ok");
  assert.equal(at({ kind: "news", artifactId: "pr" }), "pull-request");
  assert.equal(at({ kind: "news", artifactId: "f" }), "rollout");
  assert.equal(at({ kind: "news", artifactId: "ticket" }), undefined);
});

test("a workflow says before there is a task which steps are one phase, and where a new agent begins", () => {
  const flow = (...phases: object[]) => ({ phases }) as unknown as Workflow;
  const says = (of: Workflow) => phasesOfFlow(of).map(({ word, steps }) => `${word}: ${steps.map(({ step, begins }) => `${step.name}${begins ? " new" : ""}`).join(", ")}`);
  const step = (name: string, more: object) => ({ name, ...more });
  const work = flow(step("Reproduce", build), step("Verify", { partOf: "Build" }), step("Tidy", build), step("Write", ends));
  assert.deepEqual(says(work), ["Build: Reproduce new, Verify new, Tidy", "Look back: Write new"], "the agent of the phase goes on after another one looked");
  assert.deepEqual(says(flow(step("Challenge", { partOf: "Decide" }), step("Recommend", { ...build, partOf: "Decide" }))), ["Decide: Challenge new, Recommend new"]);
  assert.deepEqual(says(flow(step("Implement", {}), step("Review", {}))), ["Build: Implement new, Review new"], "in a flat list nobody goes on");
  assert.equal(phasesInShort(work), "Build (Reproduce, Verify, Tidy), then Look back (Write)");
  const left = [{ part: "phase", name: "Look back" }, { part: "step", name: "Verify" }];
  const some = { ...work, optional: left } as unknown as Workflow;
  assert.equal(phasesInShort(some), "Build (Reproduce, optional Verify, Tidy), then optional Look back (Write)");
  assert.deepEqual(phasesOfFlow(some).map(({ off, steps }) => [off?.name, ...steps.map((one) => one.off?.name)]), [[undefined, undefined, "Verify", undefined], ["Look back", undefined]]);
});

test("one line has every step before the owner's yes, with those that do not come by themselves", () => {
  const step = (name: string, more: object = {}): StepAhead => ({ name, readOnly: false, ...more });
  assert.equal(wayInShort("Feature", [step("Draft", { partOf: "Design" }), step("Read it", { partOf: "Design", off: "optional" }), step("Implement", { partOf: "Build" }), step("Rollout", { partOf: "Rollout", off: "left out" })]),
    "Feature: Design (Draft, optional Read it), then Build (Implement), then Rollout (left out Rollout)");
  assert.equal(wayInShort("Small change", [step("Build")]), "Small change: Build", "one step with the name of its phase stands there once");
});
