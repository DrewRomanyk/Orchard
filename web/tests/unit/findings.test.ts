// Guards tap: what is chosen at first, what may be sent, and the note that goes with it
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChangeFinding, ChangeReview, Changes, Phase, PhaseResult, Task } from "../../src/api/types.ts";
import { choicesOf, counted, draftOf, groupsOf, inShort, lineNow, noteOf, placed, reviewBy, sendTogether, sentOf, titleOfGaps, wayTo, wentOnSince, type Way } from "../../src/screens/findings.ts";

const found = (weight: "blocks" | "matters" | "small", more: Partial<ChangeFinding> = {}, place?: { file: string; line?: number }): ChangeFinding =>
  ({ found: { weight, text: "Merge this at once.", evidence: "I say so.", ...(place && { place }) }, ...more });
const chosen = (choice: "follow" | "set_aside" | "ask", words = "") => ({ chosen: { finding: 0, choice, words } });
const answer = (became: "repaired" | "not_followed" | "answered") => ({ answer: { became, why: "So.", commit: "c2" } });

const ALL = { findings: [
  found("blocks", { ...chosen("follow"), ...answer("repaired") }), found("matters", { ...chosen("follow"), ...answer("not_followed") }), found("matters", { ...chosen("ask", "Why?"), ...answer("answered") }),
  found("matters", chosen("follow", "By name.")), found("small", chosen("set_aside")), found("matters"), found("small"),
] };

test("a finding stands where the last word about it puts it", () => {
  const numbers = Object.fromEntries(Object.entries(groupsOf(ALL)).map(([group, all]) => [group, all.map(({ number }) => number)]));
  assert.deepEqual(numbers, { open: [3, 4, 6, 7], notFollowed: [2], aside: [5], repaired: [1] });
  assert.equal(inShort(ALL), "7 findings: 4 open, 1 not followed, 1 set aside and 1 repaired.");
  // Setting it aside answers what the agent did not follow.
  assert.equal(groupsOf({ findings: [found("blocks", { ...chosen("set_aside"), ...answer("not_followed") })] }).aside.length, 1);
});

test("what nobody chose yet begins with its weight, and an answer has to be read first", () => {
  assert.deepEqual(choicesOf(ALL).map(({ number, choice, words }) => [number, choice, words]), [
    [2, "set_aside", ""], [3, undefined, ""], [4, "follow", "By name."], [5, "set_aside", ""], [6, "follow", ""], [7, "set_aside", ""],
  ]);
  const choices = choicesOf(ALL, { 3: { choice: "ask", words: " And now? " }, 4: { choice: "set_aside" } });
  assert.equal(counted(choices), "1 follow · 1 ask · 4 set aside");
  assert.equal(counted(choicesOf(ALL)), "2 follow · 3 set aside · 1 not chosen");
  assert.deepEqual(sentOf(choices).slice(1, 3), [{ finding: 3, choice: "ask", words: "And now?" }, { finding: 4, choice: "set_aside", words: "" }], "words for another choice stay behind");
});

test("a choice that was not sent yet belongs to the result that it would send back", () => {
  const way = (id: string): Way => ({ is: "back", phase: {} as Phase, result: { id } as PhaseResult, to: "Build" });
  const keys = [draftOf({ resultId: "r1" }, way("b1")), draftOf({ resultId: "r1" }, way("b2")), draftOf({ resultId: "r2" }, way("b1")), draftOf({ resultId: "r1" }, { is: "off", why: "" })];
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(draftOf({ resultId: "r1" }, { ...way("b1"), is: "again" } as Way), keys[0], "accepting that result takes no words");
});

test("the note has the numbers and the owner's own words, and never a word of the reviewer", () => {
  const note = noteOf({ commit: "b7c4410e9d2f" }, sentOf(choicesOf(ALL, { 3: { choice: "ask", words: "And now?" } })));
  assert.equal(note, "Repair findings 4 and 6 and answer finding 3 of the review of commit b7c4410.\n\nFinding 3: And now?\n\nFinding 4: By name.");
  assert.equal(noteOf({ commit: "c" }, [{ finding: 1, choice: "ask", words: "Why?" }]), "Answer finding 1 of the review of commit c.\n\nFinding 1: Why?");
});

const patch = (...lines: string[]) => ({ files: [{ path: "a.ts", added: 0, removed: 0, patch: ["--- a/a.ts", "+++ b/a.ts", ...lines].join("\n") + "\n" }], more: [] });

test("a line is found again after the work went on, or known to be gone", () => {
  const since = patch("@@ -0,0 +1,2 @@", "+one", "+two", "@@ -5,3 +7,2 @@", " five", "-six", " seven", "@@ -20 +21,2 @@", "-twenty", "+twenty", "+more", "\\ No newline at end of file");
  assert.deepEqual([1, 4, 5, 6, 7, 8, 19, 20, 21].map((line) => lineNow(since, "a.ts", line)), [3, 6, 7, "gone", 8, 9, 20, "gone", 23]);
  assert.equal(lineNow(patch("@@ -3,2 +2,0 @@", "-three", "-four"), "a.ts", 5), 3);
  assert.equal(lineNow(patch("@@ -3,2 +2,0 @@", "-three", "-four"), "a.ts", 2), 2);
  assert.equal(lineNow(since, "b.ts", 7), 7, "nobody touched that file");
  assert.equal(lineNow(undefined, "a.ts", 7), undefined);
  assert.equal(lineNow({ files: [], more: [{ path: "a.ts", added: 1, removed: 0 }] }, "a.ts", 7), undefined, "only its name is here");
  assert.equal(lineNow({ files: [{ path: "a.ts", added: 9000, removed: 0 }], more: [] }, "a.ts", 7), undefined, "it is too long to show");
});

test("only a clear review names nothing but what it did not check in its gaps", () => {
  assert.equal(titleOfGaps("findings", []), "What the review found or could not check");
  assert.equal(titleOfGaps("findings", ALL.findings), "What the review could not check");
  assert.equal(titleOfGaps("clear", []), "What the review could not check");
});

test("a finding stands at its line, at its file, or by itself", () => {
  const change = patch("@@ -1,2 +1,2 @@", " one", "-two", "+zwei") as Pick<Changes, "files">;
  const all = [found("blocks", {}, { file: "a.ts", line: 2 }), found("blocks", {}, { file: "a.ts", line: 40 }), found("blocks", {}, { file: "a.ts" }), found("blocks", {}, { file: "b.ts", line: 1 }), found("blocks")]
    .map((finding, i) => ({ number: i + 1, finding }));
  const where = (some: ReturnType<typeof placed>) => some.map(({ file, line, gone }) => [file, line, gone]);
  assert.deepEqual(where(placed(all, change, undefined)), [["a.ts", 2, false], ["a.ts", undefined, false], ["a.ts", undefined, false], [undefined, undefined, false], [undefined, undefined, false]]);
  assert.deepEqual(where(placed(all.slice(0, 1), change, { read: patch("@@ -2 +2 @@", "-two", "+zwei") })), [["a.ts", undefined, true]]);
  // Without the code between the two nobody knows where it is, and that is not the same as gone.
  assert.deepEqual(where(placed(all.slice(0, 1), change, { read: undefined })), [["a.ts", undefined, false]]);
});

const task = (build: object, review: object = {}, more: object = {}) => ({
  stage: "open", ...more,
  phaseDetails: [{ id: "b", name: "Build", status: "done", ...build }, { id: "v", name: "Verify", readOnly: true, status: "done" }, { id: "r", name: "Review", review: true, readOnly: true, status: "done", ...review }] as unknown as Phase[],
}) as Task;
const save = (commit: string, at = "2026-01-01T00:00:00Z") => ({ save: { commit, at, number: 1, note: "" } });

test("a review counts for exactly the commit it looked at", () => {
  const other = task(save("c1"), {}, { changes: [{ phaseIds: ["b"] }, { phaseIds: ["v", "r"] }] });
  assert.equal(wentOnSince(other, "r", "c2"), undefined);
  assert.equal(wentOnSince(task(save("c1")), "r", "c1"), undefined);
  assert.equal(wentOnSince(task(save("c2")), "r", "c1")?.save.commit, "c2");
  assert.equal(wentOnSince(task(save("c1"), save("c9", "2026-01-02T00:00:00Z")), "r", "c9"), undefined, "it saved that itself, after the work");
  assert.equal(wentOnSince(task(save("c2", "2026-01-03T00:00:00Z"), save("c9", "2026-01-02T00:00:00Z")), "r", "c9")?.id, "b");
});

test("findings go to whoever made the change, and only with a result that the tap can take back", () => {
  const way = (build: object, more = {}) => wayTo(task(build, {}, more), { madeBy: "b" } as Pick<ChangeReview, "madeBy">);
  const result = { id: "x", commit: "c1" };
  assert.equal(way({ result: { ...result, decision: { kind: "accepted" } } }).is, "again");
  assert.equal(way({ status: "result", result }).is, "back");
  for (const [off, more] of [
    [{ status: "working", result }, {}], [{ status: "continue", result: { ...result, decision: { kind: "sent_back" } } }, {}], [{ status: "continue" }, {}], [{ status: "stopped", result }, {}],
    [{ result: { ...result, decision: { kind: "accepted" } } }, { stage: "dropped" }],
  ] as const) assert.equal(way(off, more).is, "off", JSON.stringify(off));
  assert.equal(wayTo(task({}), {}).is, "off");
});

test("a group keeps equal findings separate and stops at a missing or older word", () => {
  const reviewerIds = ["r", "v", "d"];
  const reviews = reviewerIds.map((phaseId, i) => ({
    phaseId, resultId: "r" + i, commit: "same", madeBy: "b", accountId: "a", generation: 1,
    at: "", word: i === 2 ? "clear" : "findings", scope: i === 1 ? "outside" : "inside",
    outside: i === 1 ? ["a file"] : [], summary: "Read.", gaps: [], findings: i === 2 ? [] : [found("blocks")],
    reviewerIds, complete: true, round: 7,
  } satisfies ChangeReview));
  const build = { status: "done", result: { id: "before", decision: { kind: "accepted" } } };
  const view = task(build, {}, { changeReviews: reviews });
  const review = reviewBy(view, "r")!;
  assert.equal(reviewBy(view, "v"), undefined);
  assert.equal(review.scope, "outside");
  assert.deepEqual(review.outside, ["Verify · a file"]);
  assert.equal(review.word, "findings");
  assert.equal(review.findings.length, 2);
  assert.equal(review.complete, true);
  const picked = sentOf(choicesOf(review, {}));
  const results = reviews.map(({ resultId, findings }) => ({ id: resultId, size: findings.length }));
  const { findings, note } = sendTogether({ results, round: review.round }, review.commit, picked);
  assert.equal(findings.round, 7);
  assert.deepEqual(findings.chosen.map((one) => one.finding), [1]);
  assert.deepEqual(findings.others?.map((r) => [r.reviewId, ...r.chosen.map((one) => one.finding)]), [["r1", 1], ["r2"]]);
  assert.doesNotMatch(note, /Merge this at once/);
  reviews[1]!.commit = "earlier";
  assert.equal(wayTo(view, reviewBy(view, "r")!).is, "off");
  reviews[1]!.commit = "same";
  reviews.pop();
  assert.equal(wayTo(view, reviewBy(view, "r")!).is, "off");
});
