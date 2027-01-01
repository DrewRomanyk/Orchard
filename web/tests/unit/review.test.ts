// Guards data: partial readings never mean no evidence, and display names cannot join accounts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checksOf, lineCounts, outcomes, partNotice, reviewGroups, reviewsOf, waiting } from "../../src/ui/review.ts";

test("the review view distinguishes missing, denied, partial and complete checks", () => {
  assert.equal(partNotice("checks", undefined), "Couldn’t read checks.");
  assert.equal(partNotice("checks", { status: "unknown" }), "Couldn’t read checks.");
  assert.equal(partNotice("checks", { status: "denied" }), "This account can’t read checks.");
  assert.equal(partNotice("checks", { status: "unsupported" }), undefined);
  assert.equal(partNotice("checks", { status: "partial", items: [] }), "Only some checks are shown.");
  assert.equal(partNotice("checks", { status: "complete", items: [] }), undefined);
  assert.equal(partNotice("diff", { status: "unsupported" }), "This source doesn’t report a diff.");
});

test("the review view matches only known IDs and keeps requests distinct from votes", () => {
  const person = { type: "person", id: "12" } as const;
  const team = { type: "team", id: "12" } as const;
  const rows = reviewsOf({
    reviewers: { status: "complete", items: [{ subject: person, requested: true }, { subject: team, requested: false, required: "yes" }] },
    votes: { status: "complete", items: [{ voter: "12", vote: "approved", version: "old" }, { voter: "13", vote: "opposed" }, { vote: "approved" }, { vote: "commented" }] },
  }, [], new Map([["person/12", "blue"], ["person/13", "blue"]]));
  assert.deepEqual(rows.map((row) => row.name), ["blue", "12", "blue", "Unknown reviewer", "Unknown reviewer"]);
  assert.equal(waiting(rows[0]!.pending), "waiting");
  assert.equal(rows[0]!.votes[0]!.version, "old");
  assert.equal(waiting(rows[1]!.pending), "required, not asked yet");
  assert.equal(rows[1]!.votes.length, 0);
  assert.equal(waiting({ required: "yes" }), "required");
  assert.equal(waiting({ requested: true }, false), undefined);
  assert.equal(waiting(undefined, true), "waiting");
});

test("the review view folds long lists of successes and places failures first", () => {
  const passed = Array.from({ length: 5 }, () => ({ result: "passed" }));
  assert.equal(checksOf(passed).folded.length, 0);
  const checks = checksOf([...passed, { result: "passed" }, { result: "running" }, { result: "failed" }]);
  assert.deepEqual(checks.visible.map(({ result }) => result), ["failed", "running"]);
  assert.equal(checks.folded.length, 6);
  assert.deepEqual(lineCounts([{ patch: "@@ -1 +1 @@\n-one\n+two\n rest" }, { patch: "+end" }]), { added: 2, removed: 1 });
});

test("the review view and the card put failures first and never turn an outage into zero", () => {
  const reviewCounts = { passed: 12, failed: 1, running: 2, approved: 2, opposed: 1 };
  const artifact = { state: "known" as const, reviewCounts };
  assert.deepEqual(outcomes(artifact, "checks"), [
    { label: "failed", count: 1, bad: true }, { label: "running", count: 2 }, { label: "passed", count: 12 },
  ]);
  assert.deepEqual(outcomes(artifact, "review"), [
    { label: "asks for changes", count: 1, bad: true }, { label: "approved", count: 2 },
  ]);
  assert.deepEqual(outcomes({ state: "known", reviewCounts: { opposed: 2 } }, "review"), [{ label: "ask for changes", count: 2, bad: true }]);
  assert.deepEqual(outcomes({ state: "known", reviewCounts: { passed: 12 } }, "checks"), [{ label: "passed", count: 12 }]);
  for (const field of ["checks", "review"]) {
    assert.deepEqual(outcomes({ state: "unknown", reviewCounts }, field), []);
    assert.deepEqual(outcomes({ state: "known" }, field), []);
  }
  assert.deepEqual(checksOf([{ result: "passed" }, { result: "failed" }]).visible, [{ result: "failed" }]);
});

test("the review view keeps objections and pending requests open above folded approvals", () => {
  const rows = reviewsOf({
    reviewers: { status: "complete", items: [{ subject: { type: "person", id: "a" }, requested: true }] },
    votes: { status: "complete", items: [
      { voter: "a", vote: "approved" }, { voter: "b", vote: "approved" }, { voter: "c", vote: "opposed" },
    ] },
  }, [], new Map());
  const { visible, folded } = reviewGroups(rows, "now");
  assert.deepEqual(visible.map(({ name }) => name), ["c", "a"]);
  assert.deepEqual(folded.map(({ name }) => name), ["b"]);
});
