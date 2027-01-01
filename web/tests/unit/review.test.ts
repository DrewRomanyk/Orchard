// Guards data: partial readings never mean no evidence, and display names cannot join accounts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checksOf, lineCounts, partNotice, reviewsOf, waiting } from "../../src/ui/review.ts";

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

test("the review view folds only more than five successes and places failures first", () => {
  const passed = Array.from({ length: 5 }, () => ({ result: "passed" }));
  assert.equal(checksOf(passed).folded.length, 0);
  const checks = checksOf([...passed, { result: "passed" }, { result: "running" }, { result: "failed" }]);
  assert.deepEqual(checks.visible.map(({ result }) => result), ["failed", "running"]);
  assert.equal(checks.folded.length, 6);
  assert.deepEqual(lineCounts([{ patch: "@@ -1 +1 @@\n-one\n+two\n rest" }, { patch: "+end" }]), { added: 2, removed: 1 });
});
