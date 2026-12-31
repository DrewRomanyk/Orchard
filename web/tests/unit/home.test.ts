// Guards tap: no other decision moves under the finger
import assert from "node:assert/strict";
import { test } from "node:test";
import { Mock } from "../../mock/server.ts";
import type { Check, Inbox, Phase, PhaseResult, Project, Task, Weight } from "../../src/api/types.ts";
import { keepPlaces, linesOf, nextOf } from "../../src/frame/lines.ts";
import { stillRead, type Facts } from "../../src/screens/answer.ts";
import { acceptable, against, checksInShort, inRow, ownPriority, plainList, plainStart, reasoned, suggested } from "../../src/screens/quick.ts";
import { howLong } from "../../src/ui/words.ts";

test("what was decided keeps its place, so nothing else comes under the finger", () => {
  const keep = (last: string, now: string, taken: string) => keepPlaces([...last], [...now], new Set(taken)).join("");
  assert.equal(keep("abcd", "acd", "b"), "abcd");
  assert.equal(keep("abcd", "cd", "ab"), "abcd", "two in a row, also at the top");
  assert.equal(keep("abcd", "ab", "cd"), "abcd");
  assert.equal(keep("abcd", "dax", "b"), "dabx", "below what stood above it, wherever the Host has that now");
  assert.equal(keep("abcd", "abcd", "b"), "abcd", "the inbox can still have it");
  assert.equal(keep("abcd", "ca", ""), "ca", "without a decision the order is the Host's");
});

test("the next decision is the one below, then the first that was left", () => {
  assert.equal(nextOf(["a", "b", "c"], "b", ["a", "c"]), "c");
  assert.equal(nextOf(["a", "b", "c"], "a", ["c"]), "c", "one that was decided meanwhile is left out");
  assert.equal(nextOf(["a", "b", "c"], "c", ["a", "c"]), "a");
  assert.equal(nextOf(["a", "b"], "b", ["b"]), undefined);
});

test("each line leads to where its decision is, in the order of the Host", () => {
  const item = { id: "i1", section: "needs_you", kind: "question", title: "Which?", detail: "T", taskId: "t1", phaseId: "p1", requestId: "q1", project: "P", at: "" } as const;
  const lines = [{ of: "lead", id: "r1" }, { of: "item", id: "i1" }, { of: "item", id: "i2" }, { of: "item", id: "gone" }, { of: "list", id: "r1", message: 3 }, { of: "thread", id: "h1" }, { of: "draft", id: "4" }, { of: "initiative", id: "g1" }]
    .map((line) => ({ ...line, priority: "normal", holdsUp: 0 }));
  const inbox = { items: [item, { ...item, id: "i2", kind: "approve_design", requestId: undefined }], lines } as unknown as Inbox;
  const known = { inbox, projects: [{ id: "r1", name: "P" }] as never, tasks: [{ id: "t1", projectId: "r1" }] as never, threads: [], initiatives: [], drafts: [{ number: 4, projectId: "r1" }] as never };
  assert.deepEqual(linesOf(known).map(({ to }) => to), [
    "#/home?panel=lead.r1", "#/home?panel=phase.t1.p1.q1", "#/tasks/t1?phase=p1&show=design", "#/projects/r1/proposal?message=3", "#/threads/h1", "#/projects/r1/new?draft=4", "#/initiatives/g1",
  ]);
  assert.equal(linesOf(known)[1]!.project?.name, "P");
  const keys = linesOf(known).map(({ key }) => key);
  assert.equal(new Set(keys).size, keys.length);
  const next = { ...inbox, items: [{ ...item, id: "i9", requestId: "q2" }, inbox.items[1]!], lines: lines.map((line) => ({ ...line, ...(line.id === "i1" && { id: "i9" }), since: "later" })) } as unknown as Inbox;
  assert.deepEqual(linesOf({ ...known, inbox: next }).map(({ key }) => key), keys, "what takes the place of one is the same line");
});

test("only a question that is short with all that belongs to it is answered in the row", () => {
  const mock = new Mock();
  const [request, task] = mock.request("req-point");
  const short = { ...request, options: ["10 minutes", "5 minutes"].map((label) => ({ responseId: label, label, consequence: "" })) };
  assert.equal(inRow(short, task), true);
  assert.equal(inRow({ ...short, options: [] }, task), false);
  assert.equal(inRow({ ...short, options: [...short.options, ...short.options] }, task), false, "four answers");
  assert.equal(inRow({ ...short, options: [{ ...short.options[0]!, label: "x".repeat(29) }] }, task), false);
  assert.equal(inRow({ ...short, requestedScope: "Write to the calendar" }, task), false, "it asks to be allowed something");
  assert.equal(inRow({ ...short, original: request }, task), false, "the Lead has put it into other words");
  assert.equal(inRow({ ...short, leadNote: "Look at the costs" }, task), true, "the row says it");
  assert.equal(inRow({ ...short, safeDefault: "x".repeat(300) }, task), true, "it stands only on the page of the question");
  for (const more of ["situation", "leadNote", "ownerBecause", "recommendation"]) assert.equal(inRow({ ...short, [more]: "x".repeat(300) }, task), false, more);
  assert.equal(inRow({ ...short, options: [{ ...short.options[0]!, consequence: "x".repeat(300) }] }, task), false);
  assert.equal(inRow({ ...short, with: "lead" }, task), false);
  assert.equal(inRow({ ...short, publication: request.publication - 1 }, task), false, "the design was approved again");
  assert.equal(inRow(short, { ...task, stage: "dropped" }), false);
  const beside = { ...short, id: "q9", state: "answered", with: "lead" } as const;
  assert.equal(inRow(short, { ...task, requests: [beside, short] }), false, "the worker also goes on with an answer that the row does not show");
  assert.equal(inRow(short, { ...task, requests: [{ ...beside, generation: request.generation - 1 }, short] }), true, "an earlier worker asked that");
});

test("what the owner did to one question hides no other news", () => {
  const facts = (outdates: string, ...versions: number[]) => ({ newest: outdates === "r1" ? 1 : 2, outdates: { id: outdates }, questions: versions.map((version, i) => ({ id: `q${i + 1}`, version })) }) as unknown as Facts;
  const now = facts("r2", 2, 1, 2);
  assert.deepEqual(stillRead({ facts: facts("r1", 1, 1, 1), own: ["q1"] }, now), { ...facts("r1", 2, 1, 1), outdates: { id: "r2" } });
});

test("a start is told in one line only if there is nothing else to say about it", () => {
  const mock = new Mock();
  const [phase, task] = mock.phase("t-replay-build");
  const [project, codex] = [mock.project(task.projectId), mock.world.accounts[0]!];
  const [at, says] = ["2026-12-21T09:00:00Z", "Something."];
  assert.equal(plainStart(phase, project, codex), true);
  assert.equal(plainStart(phase, project, { ...codex, budget: "not_set" }), true, "an answer needs no budget");
  assert.equal(plainStart(phase, undefined, codex), false);
  assert.equal(plainStart(phase, { ...project, paused: { number: 1, at, by: "Drew", goesOn: [task.id] } }, codex), false);
  assert.equal(plainStart({ ...phase, startsWithout: { says, asksFirst: false } }, project, codex), false);
  for (const change of [
    { available: false }, { asking: true }, { limit: { until: at, guessed: true } }, { kept: { at, why: says } }, { plugin: "away" }, { billed: "by_use" }, { billed: "unknown" }, { budget: "spent" },
  ] as const) assert.equal(plainStart(phase, project, { ...codex, ...change } as typeof codex), false, JSON.stringify(change));
});

test("an answer is suggested only if the suggestion is exactly that, and else its own words are shown", () => {
  const options = ["10 minutes", "10 minutes and a call", "No", "Delete"].map((label) => ({ responseId: label, label, consequence: "" }));
  const of = (recommendation?: string) => {
    const request = { options, ...(recommendation !== undefined && { recommendation }) };
    return [suggested(request)?.label, reasoned(request)];
  };
  assert.deepEqual(of(" 10 Minutes and a call. "), ["10 minutes and a call", undefined]);
  for (const other of ["10 minutes, because places are few.", "No strong opinion", "Delete nothing", "Not 10 minutes", "."]) assert.deepEqual(of(other), [undefined, other]);
  assert.deepEqual(of(undefined), [undefined, undefined]);
});

test("a list is accepted in the row only if that approves no design and starts nothing", () => {
  const line = { approves: false } as never;
  assert.equal(plainList({ tasks: [line, line] }), true);
  assert.equal(plainList({ tasks: [line, { approves: true } as never] }), false);
  assert.equal(plainList({ tasks: Array(6).fill(line) }), false, "not all of the titles stand there");
  assert.equal(plainList({ tasks: [{ approves: false, starts: {} } as never] }), false);
});

test("a new task shows its priority unless it is the normal one that it would have anyway", () => {
  const [normal, high] = (["normal", "high"] as const).map((level) => ({ priority: { level, from: "own" } }) as const);
  assert.equal(ownPriority({}, high), undefined);
  assert.equal(ownPriority({ priority: "low" }, normal), "low");
  assert.equal(ownPriority({ priority: "normal" }, normal), undefined);
  assert.equal(ownPriority({ priority: "normal" }, high), "normal", "it lowers it");
  assert.equal(ownPriority({ priority: "normal", initiativeId: "i1" }, normal), "normal", "the initiative can have another one");
});

test("a result is accepted in its row whatever speaks against it, unless the Host would refuse that", () => {
  const of = (change: (phase: Phase, task: Task) => void = () => {}) => {
    const [phase, task] = new Mock().phase("t-late-build");
    change(phase, task);
    return acceptable(phase, task)?.id;
  };
  assert.equal(of(), "res-late", "a check failed, and the agent names gaps");
  assert.equal(of((phase) => { phase.result!.summary = "x".repeat(2000); }), "res-late");
  assert.equal(of((phase) => { phase.result!.offer = { with: "owner", because: "A check failed." }; }), "res-late");
  assert.equal(of((phase) => { phase.result!.offer = { with: "lead" }; }), undefined);
  assert.equal(of((phase) => { phase.status = "working"; }), undefined, "the worker goes on from it");
  assert.equal(of((phase) => { phase.result!.decision = { kind: "accepted" } as never; }), undefined);
  assert.equal(of((_, task) => { task.stage = "dropped"; }), undefined);
  assert.equal(of((phase) => { phase.yes++; }), undefined, "the design was approved again");
});

test("how the checks ended is said in a few words, and only passed ones pass", () => {
  const of = (...states: Check["state"][]) => checksInShort(states.map((state) => ({ state })));
  assert.deepEqual([of(), of("pass"), of("fail"), of("running"), of("waiting")], ["No checks", "The check passed", "The check failed", "The check still runs", "The check has no result"]);
  assert.equal(of("pass", "pass"), "All 2 checks passed");
  assert.equal(of("pass", "fail", "pass"), "1 of 3 checks failed");
  assert.equal(of("fail", "running", "unknown", "cancelled", "pass"), "1 of 5 checks failed, 1 still running, 2 without a result");
});

test("whatever speaks against a result is named in its row, and nothing else is", () => {
  const mock = new Mock();
  const [phase, task] = mock.phase("t-late-build");
  const project = mock.project(task.projectId);
  const result = { ...phase.result!, gaps: [] };
  const few = (change: Partial<PhaseResult>, its = task, where: Project = project) => against({ ...result, ...change }, phase.checks, its, where).map(({ few }) => few);
  assert.deepEqual(few({}), []);
  assert.deepEqual(few({ review: { word: "clear", generation: 1 }, offer: { with: "owner" }, steered: { word: "unknown", products: ["A"], plugins: ["a"] } }), [], "none of these is a word against it");
  assert.deepEqual(few({ gaps: ["One."] }), ["The agent names 1 gap"]);
  assert.deepEqual(few({ gaps: ["One.", "Two."], review: { word: "findings", generation: 1 } }), ["The review says: findings", "The reviewer names 2 gaps"]);
  const claim = (id: string, ...parts: string[]) => ({ resultId: id, phaseId: "p", generation: 1, parts });
  assert.deepEqual(few({ review: { word: "clear", generation: 1, scope: "outside" }, outside: [claim("a", "A dark mode")] }), ["A review says that 1 part is outside what you approved"], "also beside a clear word");
  assert.deepEqual(few({ outside: [claim("a", "A dark mode"), claim("b", "A dark mode", "A sound")] }), ["A review says that 2 parts are outside what you approved"], "what two of them say is said once");
  assert.deepEqual(few({ review: { word: "clear", generation: 1, scope: "unknown" } }), ["The review does not say if it stays inside what you approved"]);
  const silent = { word: "clear", generation: 1, scope: "unknown" } as const;
  const why = "A review of this commit did not say whether the change stayed inside what you approved.";
  for (const because of [why, `Not every check passed. ${why}`]) {
    const offer = { with: "owner", because } as const;
    assert.deepEqual(few({ review: silent, offer }), [because.slice(0, -1)]);
    assert.deepEqual(against({ ...result, review: silent, offer }, phase.checks, task, project).flatMap(({ all }) => all), [because]);
  }
  assert.deepEqual(few({ review: silent, offer: { with: "owner", because: "The project has no Lead." } }), ["The review does not say if it stays inside what you approved", "The project has no Lead"]);
  assert.deepEqual(few({ review: { word: "clear", generation: 1, scope: "inside" } }), []);
  const found = (...weights: Weight[]) => few({ findings: weights.map((weight) => ({ weight, text: "It is slow.", evidence: "" })), review: { word: "findings", generation: 1 } });
  assert.deepEqual([found("small"), found("blocks"), found("blocks", "blocks"), found("blocks", "matters", "small"), found("blocks", "blocks", "small")].flat(), [
    "The reviewer found 1 problem", "The reviewer found 1 problem that blocks", "The reviewer found 2 problems that block", "The reviewer found 3 problems, 1 that blocks", "The reviewer found 3 problems, 2 that block",
  ]);
  const summary = "x".repeat(320);
  assert.deepEqual(few({ summary }), [], "all of it stands in the row");
  assert.deepEqual(against({ ...result, summary: `${summary}y` }, phase.checks, task, project), [{ title: "What the worker says it made", all: [`${summary}y`] }]);
  assert.deepEqual(few({ offer: { with: "owner", because: "The project has no Lead." } }), ["The project has no Lead"]);
  assert.deepEqual(few({ offer: { with: "owner", because: "It did not say yes.", note: "Look at the prices." } }), ["The Lead leaves it to you"]);
  assert.deepEqual(few({ steered: { word: "yes", products: ["A"], plugins: ["a"] } }), ["Somebody also wrote to this agent"]);
  assert.deepEqual(few({}, { ...task, design: { ...task.design, edit: { protectedSections: [], otherSections: [], closes: [] } } }), ["A newer brief waits for you"]);
  assert.deepEqual(few({}, task, { ...project, olderChecks: [{ taskId: task.id } as never] }), ["The project has other checks now"]);
  const [none] = against(result, [], task, project);
  assert.equal(none!.few, undefined, "how the checks ended says it already");
  assert.match(String(none!.all[0]), /no checks/);
});

test("how long something waits is said in one unit", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  const of = (at: string) => howLong(at, now);
  assert.deepEqual([of("2026-12-26T11:59:30Z"), of("2026-12-26T11:36:00Z"), of("2026-12-26T09:10:00Z"), of("2026-12-24T11:00:00Z"), of("2026-12-26T12:03:00Z"), of("nothing")], ["now", "24 min", "2 h", "2 days", "now", ""]);
});

test("the mock orders as the Host does: what blocks others, then the priority, then the oldest", () => {
  const mock = new Mock();
  const { tasks } = mock.world;
  const items = tasks.slice(0, 3).map(({ id, projectId }, i) => ({ id: `i${i}`, section: "needs_you", kind: "start", taskId: id, title: "", detail: "", project: projectId, at: `2026-12-26T0${i}:00:00Z` }) as const);
  const order = () => mock.home.lines({ items: [...items], asks: [], leads: [], proposals: [], drafts: [], threads: [] }, []).map(({ id }) => id).join(" ");
  assert.equal(order(), "i0 i1 i2");
  mock.home.own.set(tasks[2]!.id, "high");
  assert.equal(order(), "i2 i0 i1");
  tasks[4]!.waits = [{ on: tasks[1]!.id } as never];
  assert.equal(order(), "i1 i2 i0");
  mock.home.sorted = "priority";
  assert.equal(order(), "i2 i1 i0");
  mock.home.sorted = "oldest";
  assert.equal(order(), "i0 i1 i2");
});
