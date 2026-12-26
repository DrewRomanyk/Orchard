import assert from "node:assert/strict";
import { test } from "node:test";
import type { Artifact, Changes, PhaseResult } from "../../src/api/types.ts";
import { diffSnippet, flagSummary, parsePrData, prNextStep, prState, projectPullLink, reviewCommentParts } from "../../src/screens/pullRequestView.ts";

const PATCH = `--- /dev/null
+++ b/scripts/schedule.sh
@@ -0,0 +1,8 @@
+#!/bin/sh
+deadline="$1"
+elapsed=0
+while [ "$elapsed" -lt "$deadline" ]; do
+  sleep 60
+  elapsed=$((elapsed + 60))
+done
+echo "ready"
`;

test("diffSnippet extracts context lines around the target line and omits missing files or lines", () => {
  const changes: Changes = { of: "sent", from: "a", to: "b", files: [{ path: "scripts/schedule.sh", added: 8, removed: 0, patch: PATCH }], more: [] };
  const snippet = diffSnippet(changes, "scripts/schedule.sh", 4, 2);
  assert.ok(snippet);
  assert.deepEqual(snippet.map((l) => [l.newNum, l.target, l.text]), [
    [2, false, 'deadline="$1"'],
    [3, false, "elapsed=0"],
    [4, true, 'while [ "$elapsed" -lt "$deadline" ]; do'],
    [5, false, "  sleep 60"],
    [6, false, "  elapsed=$((elapsed + 60))"],
  ]);
  assert.equal(diffSnippet(changes, "scripts/schedule.sh", 99), undefined);
  assert.equal(diffSnippet(changes, "missing.sh", 4), undefined);
  assert.equal(diffSnippet(undefined, "scripts/schedule.sh", 4), undefined);
});

test("projectPullLink only auto-matches complete pull request links for the project", () => {
  assert.equal(projectPullLink("https://github.com/tide/timer/pull/12", "github.com", "tide/timer"), "https://github.com/tide/timer/pull/12");
  assert.equal(projectPullLink("  https://github.com/tide/timer/pull/7  ", "github.com", "tide/timer"), "https://github.com/tide/timer/pull/7");
  assert.equal(projectPullLink("https://github.com/tide/timer/pull/", "github.com", "tide/timer"), undefined);
  assert.equal(projectPullLink("https://github.com/other/repo/pull/12", "github.com", "tide/timer"), undefined);
  assert.equal(projectPullLink("https://github.com/tide/timer/pull/12/files", "github.com", "tide/timer"), undefined);
});

test("reviewCommentParts pairs summary, findings, and gaps cleanly", () => {
  const result: PhaseResult = {
    id: "r1", commit: "abc", publication: 1, revision: 1, at: "2026-12-26T00:00:00Z", summary: "Summary",
    gaps: ["Not checked"],
    findings: [{ weight: "blocks", place: { file: "scripts/schedule.sh", line: 4 }, text: "Drift", evidence: "Line 4" }],
  };
  const parts = reviewCommentParts(result, [
    { read: "Summary", text: "Summary" },
    { read: "Finding", text: "Finding link" },
    { read: "Gaps", text: "Gaps" },
  ]);
  assert.deepEqual(parts.map((p) => p.kind), ["summary", "finding", "gaps"]);
  assert.equal(parts[1]!.kind === "finding" && parts[1]!.finding.place?.line, 4);
});

function prArtifact(fields: Record<string, string | number | boolean | undefined>, data?: object, actions: Artifact["actions"] = []): Pick<Artifact, "fields" | "actions" | "rules" | "data"> {
  return {
    fields: Object.entries(fields).flatMap(([name, value]) => (value === undefined ? [] : [{ name, title: name, type: typeof value === "boolean" ? "yes_no" : typeof value === "number" ? "number" : "text", value }])),
    actions,
    rules: [],
    data: data ? JSON.stringify(data) : "",
  };
}

test("prState and prNextStep separate optional check failures, reviewer waits, and bot waits, and omit unknown state", () => {
  const unknown = prArtifact({});
  assert.equal(prState(unknown), undefined);
  assert.equal(prNextStep(unknown, undefined), undefined);

  const draft = prArtifact({ state: "open", draft: true, base: "main" });
  assert.equal(prState(draft), "draft");
  assert.equal(prNextStep(draft, undefined), "Draft — mark ready for review when done.");

  const merged = prArtifact({ state: "merged", base: "next" });
  assert.equal(prState(merged), "merged");
  assert.equal(prNextStep(merged, undefined), "Merged into next.");

  const closed = prArtifact({ state: "closed" });
  assert.equal(prState(closed), "closed");
  assert.equal(prNextStep(closed, undefined), "Closed without merging.");

  const mixed = prArtifact(
    { state: "open", draft: false, checks: "failed", review: "approved", asked_without_approval: 1, open_conversations: 0, merge: "ready_without_all_checks", base: "main" },
    {
      checks: [
        { name: "Lint", state: "passed", required: true },
        { name: "Docs", state: "failed", required: false },
      ],
      reviews: [{ id: "r1", by: "jo", app: false, state: "commented", current: true }],
      awaited: [],
      unapproved: ["jo"],
    },
  );
  assert.equal(prNextStep(mixed, parsePrData(mixed.data)), "1 optional check failed · Waiting for jo's approval.");

  const waitingBot = prArtifact(
    { state: "open", draft: false, base: "main" },
    undefined,
    [{ id: "a1", artifactId: "p1", artifact: "PR", action: "merge", title: "Merge with the bot", input: [], changes: "", protects: "", version: "v1", state: "asked", by: "owner", at: "2026-12-26T00:00:00Z", seenByOthers: true, canBeUndone: false, request: { state: "running", also: [], tries: [{ actionId: "a1", at: "2026-12-26T00:00:00Z", state: "running" }] } }],
  );
  assert.equal(prNextStep(waitingBot, undefined), "Waiting for Merge with the bot.");
});

test("flagSummary shows live share and delta when known, and omits unknown state", () => {
  assert.equal(flagSummary({ fields: [], news: [], rules: [] }), undefined);
  assert.equal(flagSummary({ fields: [{ name: "state", title: "State", type: "choice", value: "off" }], news: [], rules: [] }), "Off");
  assert.equal(flagSummary({
    fields: [
      { name: "state", title: "State", type: "choice", value: "on" },
      { name: "targeting", title: "Targeting", type: "choice", value: "fractional" },
      { name: "percent", title: "Percent", type: "number", value: 25 },
    ],
    news: [{ id: 1, event: "split_changed", says: "Changed", at: "2026-12-26T00:00:00Z", reading: 2, was: 15, is: 25 }],
    rules: [],
  }), "25% live · up from 15%");
});
