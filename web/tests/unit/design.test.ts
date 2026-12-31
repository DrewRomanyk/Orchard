// Guards tap: which version a yes on the page is about
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Designing, Phase, Task } from "../../src/api/types.ts";
import { answersIn, calledOf, isUnreviewed, madeFrom, nameOf, newerIn, reviewOf, textAt } from "../../src/ui/design.ts";
import { phasesOf } from "../../src/ui/phases.ts";
import { keyOf, nowAt, placeIn } from "../../src/ui/way.ts";

const at = "2026-12-28T09:00:00Z";
const line = (number: number) => ({ number, author: "Drew", at });
const works = { generation: 1, accountId: "a", startedAt: at };
const run = { ...works, endedAt: at };
const phase = (id: string, status: string, more: object = {}) => ({ id, name: id, status, yes: 0, history: [], ...(["result", "done"].includes(status) && { result: { id: `res-${id}` } }), ...more }) as unknown as Phase;
const draft = (status: string, more: object = {}) => phase("draft", status, { designs: true, partOf: "Design", ...more });
const build = (status = "blocked") => phase("build", status, { partOf: "Build" });
const yes = (number: number, revision: number) => ({ number, revision, by: "Drew", at });
const version = (revision: number, more: object = {}) => ({ revision, by: "a", at, accepted: 1, forBrief: true, reviews: [], wrote: { phaseId: "draft", generation: 1 }, ...more });

/** A task whose agent designs. `briefs` and `designs` are the numbers of the revisions. */
const task = (briefs: number[], designs: ReturnType<typeof version>[], phases: Phase[], { accepted, design, ...more }: { accepted?: object; design?: object; [more: string]: unknown } = {}) => ({
  id: "t", stage: "open", onlyReads: false, plan: { merged: [], words: [] }, requests: [], artifacts: [], rollouts: [], phaseDetails: phases, ...more,
  design: { latest: { number: Math.max(...briefs, ...designs.map(({ revision }) => revision)) }, revisions: [...briefs, ...designs.map(({ revision }) => revision)].sort().map(line), ...design },
  designing: { brief: { number: briefs.at(-1), text: "What I want." }, versions: designs, undoes: [], template: "", ...(accepted && { accepted }), ...(designs.length && { design: { number: designs.at(-1)!.revision, text: "How it is built." } }) } as unknown as Designing,
}) as unknown as Task;
const now = (of: Task) => keyOf(nowAt(of, undefined));
const place = (of: Task, address: string, edits: ("brief" | "design")[] = []) => {
  const { at, leads } = placeIn(of, undefined, new URLSearchParams(address), edits);
  return [keyOf(at), leads];
};
const says = (of: Task) => phasesOf(of, undefined)[0]!.steps.map((step) => `${step.word}${step.says ? ` ${step.says}` : ""} ${step.is}`).join(", ");

const first = task([1], [], [draft("blocked"), build()]);
const asks = task([1, 2], [], [draft("asks", { run, yes: 1 }), build()], { accepted: yes(1, 2), requests: [{ id: "q", phaseId: "draft", publication: 1 }, { id: "p", phaseId: "draft", publication: 1 }] });
const written = task([1], [version(2), version(3)], [draft("done", { run, yes: 1 }), build()], { accepted: yes(1, 1) });
const stopped = task([1], [version(2)], [draft("stopped", { run, yes: 1 }), build()], { accepted: yes(1, 1) });
const byHand = task([1], [version(2, { wrote: undefined })], [draft("ready", { yes: 1 }), build()], { accepted: yes(1, 1) });
const approved = task([1], [version(2)], [draft("done", { run, yes: 1 }), build("ready")], { accepted: yes(1, 1), design: { publication: yes(1, 2) } });

test("a brief and a design are counted for themselves", () => {
  const both = task([1, 3], [version(2), version(4)], [draft("done")], { accepted: yes(2, 3) });
  assert.deepEqual([1, 2, 3, 4].map((revision) => nameOf(both, revision)), ["r1", "v1", "r3", "v2"]);
  assert.deepEqual([calledOf(both, 3), calledOf(both, 4)], ["brief r3", "design v2"]);
  assert.deepEqual(textAt(both, "brief").revisions.map(({ number }) => number), [1, 3]);
  assert.deepEqual(textAt(both, "design").revisions.map(({ number }) => number), [2, 4]);
  assert.equal(textAt(both, "design").yes, undefined, "the yes to the brief is none to the design");
  assert.equal(textAt(first, "design").newest, undefined);
  const plain = { ...first, designing: undefined } as unknown as Task;
  assert.deepEqual([textAt(plain, "brief").word, nameOf(plain, 1)], ["brief", "r1"], "without a design there is one text");
});

test("until its design is approved, a task is at the brief, then with its agent, then at the design", () => {
  assert.equal(now(first), "brief");
  assert.equal(now(asks), "phase-draft");
  assert.equal(now(stopped), "phase-draft", "what the agent needs comes first");
  assert.equal(now(written), "design");
  assert.equal(now(byHand), "design", "nobody waits for an agent that the owner did without");
  assert.equal(now(approved), "phase-build");
  const older = task([1, 3], [version(2, { forBrief: false, wrote: undefined })], [draft("ready", { yes: 2 }), build()], { accepted: yes(2, 3) });
  assert.equal(now(older), "phase-draft", "a design for another brief is none for this one");
});

test("an address leads to the text that it names, and to the brief while there is no design", () => {
  assert.deepEqual(place(first, "show=design"), ["brief", undefined]);
  assert.deepEqual(place(asks, "show=brief"), ["phase-draft", "brief"]);
  assert.deepEqual(place(written, "show=brief"), ["design", "brief"]);
  assert.deepEqual(place(written, "show=design&rev=2"), ["design", "design"]);
  assert.deepEqual(place(written, "show=design&rev=1"), ["design", "brief"], "the revision says which text it is");
  assert.deepEqual(place(written, "show=brief", ["brief"]), ["brief", undefined], "whoever writes there has the bar");
  assert.deepEqual(place(approved, "show=design"), ["phase-build", "design"]);
});

test("the address of a step that designs leads to the design", () => {
  const made = { run, yes: 1, result: { id: "res", decision: { kind: "accepted" } } };
  const built = { ...approved, phaseDetails: [draft("done", made), build("ready")] };
  assert.deepEqual(place(built, "phase=draft"), ["phase-build", "design"], "among the changes there is nothing of it");
  assert.deepEqual(place({ ...written, phaseDetails: [draft("done", made), build()] }, "phase=draft"), ["design", undefined], "it is what is asked");
  assert.deepEqual(place(built, "phase=draft&show=build"), ["phase-build", "changes"]);
});

test("whoever comes for the design of an agent that stopped can decide about it", () => {
  assert.deepEqual(place(stopped, "show=design"), ["design", undefined]);
  assert.deepEqual(place(stopped, ""), ["phase-draft", undefined]);
  const atWork = task([1], [version(2)], [draft("working", { run: works, yes: 1 }), build()], { accepted: yes(1, 1) });
  assert.deepEqual(place(atWork, "show=design"), ["phase-draft", "design"], "it may still write another one");
  assert.deepEqual(place({ ...stopped, stage: "dropped" }, "show=design"), ["phase-draft", "design"]);
  const older = task([1, 3], [version(2, { forBrief: false })], [draft("ready", { yes: 2 }), build()], { accepted: yes(2, 3) });
  assert.deepEqual(place(older, ""), ["phase-draft", undefined], "its agent writes one for the new brief");
  assert.deepEqual(place(older, "show=design"), ["design", undefined], "and the owner can still take the one from before");
});

test("an address leads to what an agent that designed was asked or still needs, also once the design is there", () => {
  const requests = [{ id: "q", phaseId: "draft", publication: 1, with: "lead" }];
  const answered = { ...written, requests } as unknown as Task;
  assert.deepEqual(place(answered, "phase=draft&question=q"), ["phase-draft", undefined]);
  assert.deepEqual(place(answered, "question=q"), ["phase-draft", undefined]);
  assert.deepEqual(place(answered, "phase=draft&question=q&show=design"), ["design", undefined], "from there one gets back to it");
  const own = { ...written, requests: [{ ...requests[0], with: "owner" }] } as unknown as Task;
  assert.deepEqual(place(own, "phase=draft&question=q"), ["design", undefined], "there the owner waits for it after their own answer");
  assert.deepEqual(place(own, "phase=draft&question=q&show=asked"), ["phase-draft", undefined], "and here they want to read that");
  // The owner wrote a design while the agent waits for an answer.
  const open = task([1], [version(2, { wrote: undefined })], [draft("asks", { run, yes: 1 }), build()], { accepted: yes(1, 1), requests });
  assert.equal(now(open), "design");
  assert.deepEqual(place(open, "phase=draft"), ["phase-draft", undefined]);
  assert.deepEqual(place(byHand, "phase=draft"), ["phase-draft", undefined], "it can still begin");
  const placed = placeIn(open, undefined, new URLSearchParams("phase=draft"));
  assert.equal(placed.phase?.id, "draft", "what is asked is about that one");
});

test("a newer brief waits only until a design is approved", () => {
  const newer = (more: object = {}) => task([1, 3], [version(2)], [draft("done", { run, yes: 1 }), build()], { accepted: yes(1, 1), ...more });
  assert.equal(newerIn(newer()), "brief");
  assert.equal(newerIn(written), undefined);
  assert.equal(newerIn(newer({ design: { publication: yes(1, 2) } })), undefined);
  const over = newer({ design: { publication: yes(1, 2) } });
  assert.match(says(over), /^Brief r1 past/, "nobody sent r3, so it is not what is built");
  assert.match(says(newer()), /^Brief r3 now/);
  assert.equal(newerIn({ ...approved, design: { ...approved.design, edit: {} } } as unknown as Task), "design");
});

test("the brief that a design was made from is named only if that is the one that has the yes", () => {
  const twice = task([1, 3, 4], [version(2, { forBrief: false }), version(5)], [draft("done", { run, yes: 2 }), build()], { accepted: yes(2, 3) });
  assert.equal(madeFrom(twice, 2), "an earlier brief than the one that you sent");
  assert.equal(madeFrom(twice, 5), "r3");
});

test("the phase Design is one card with the brief, the questions and the design", () => {
  assert.equal(says(first), "Brief r1 now, Align later, Design later, Your yes later");
  assert.equal(says(asks), "Brief r2 past, Align 2 questions now, Design later, Your yes later");
  assert.equal(says(written), "Brief r1 past, Align past, Design v2 past, Your yes now");
  assert.equal(says(stopped), "Brief r1 past, Align past, Design v1 now, Your yes later");
  assert.equal(says(approved), "Brief r1 past, Align past, Design v1 past, Approved v1 past");
  assert.match(says(byHand), /^Brief r1 past, Align left, Design v1 past, Your yes now$/, "no agent asked anything");
  assert.deepEqual(phasesOf(written, undefined).map(({ word }) => word), ["Design", "Build"], "the brief has no card of its own there");
});

const finding = (answer?: object) => ({ found: { weight: "matters", text: "It is late.", evidence: "Read." }, ...(answer && { answer }) });
const review = (resultId: string, ...findings: object[]) => ({ review: { resultId, accountId: "b", at, word: "findings", summary: "", gaps: [], findings }, reviews: [{ phaseId: "read", generation: 1 }] });
const reads = (status: string, more: object = {}) => phase("read", status, { designs: true, review: true, partOf: "Design", ...more });
const reviewed = version(2, review("r-1", finding()));
const repairs = (more: object = {}, status = "continue") => task([1], [reviewed, version(3, more)], [draft("done", { run, yes: 1 }), reads(status, { run, yes: 1 }), build()], { accepted: yes(1, 1) });
const again = (of: Task) => ({ ...of, designing: { ...of.designing, reviewAgain: "read" } }) as Task;

test("a design that was repaired waits for the owner, and for another review only if they ask for one", () => {
  assert.equal(now(task([1], [version(2)], [draft("done", { run, yes: 1 }), reads("ready"), build()], { accepted: yes(1, 1) })), "phase-read", "its first review comes first");
  const left = again(repairs());
  assert.equal(now(left), "design");
  assert.deepEqual(place(left, "phase=read"), ["phase-read", undefined], "they came to start it");
  assert.deepEqual(place({ ...left, stage: "dropped" } as Task, "phase=read"), ["design", undefined]);
  assert.equal(now(repairs({ reviews: [{ phaseId: "read", generation: 2 }] }, "working")), "phase-read");
  assert.equal(says(left), "Brief r1 past, Align past, Design v2 past, read v1 past, Your yes now", "the review was about the version before");
});

test("a review stands with its own version, and with the ones after it that nobody reviewed", () => {
  const of = (all: Task, revision: number) => reviewOf(all, revision)?.review.resultId;
  assert.deepEqual([1, 2, 3].map((revision) => of(repairs(), revision)), [undefined, "r-1", "r-1"]);
  assert.equal(of(repairs(review("r-2")), 3), "r-2");
  assert.equal(of(repairs({ accepted: 2 }), 3), undefined, "what was found was about another brief");
  const older = task([1, 3, 5], [version(2, { ...review("r-1"), forBrief: false }), version(4, { accepted: 2, forBrief: false }), version(6, { accepted: 3 })], [draft("done")], { accepted: yes(3, 5) });
  assert.deepEqual([2, 3].map((revision) => isUnreviewed(repairs(), revision)), [false, true]);
  assert.equal(isUnreviewed(older, 6), false, "nobody reviewed any design for this brief");
  assert.equal(of(older, 4), undefined, "both briefs are over, and they are two");
  const { open, notFollowed, repaired } = answersIn(review("r-1", finding(), finding({ became: "repaired", why: "Now it is.", revision: 3 }), finding({ became: "not_followed", why: "No.", revision: 3 }), finding()).review as never);
  assert.deepEqual([open, notFollowed, repaired].map((all) => all.map(({ number }) => number)), [[1, 4], [3], [2]]);
});
