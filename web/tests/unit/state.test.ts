// Guards tap: nothing reads as done, or as in need of the owner, before the Host says so
import assert from "node:assert/strict";
import { test } from "node:test";
import type { InboxItem, InitiativeSummary, PhaseStatus, TaskSummary, Thread } from "../../src/api/types.ts";
import { groupOf, homeOf, inWords, leadIs, phaseDot, statesOf, threadGroup, unseenIn } from "../../src/frame/state.ts";
import { threadWord } from "../../src/ui/words.ts";

const task = (...statuses: PhaseStatus[]): TaskSummary => ({
  id: "t", shortName: "TT-1", projectId: "p", title: "T", workflow: "w", updatedAt: "2026-12-22T10:00:00Z",
  phases: statuses.map((status, i) => ({ id: `t-${i}`, name: `Phase ${i}`, status })),
  stage: "open", waits: [], followed: [], waitedForBy: [], onlyReads: false, priority: { level: "normal", from: "nobody" },
});
const item = (kind: InboxItem["kind"], section: InboxItem["section"] = "needs_you"): InboxItem => ({
  id: kind, section, kind, title: "", detail: "", taskId: "t", project: "P", at: "2026-12-22T10:00:00Z",
});
const state = (of: TaskSummary, ...items: InboxItem[]) => statesOf([of], items).get("t");

test("a task needs the owner only if the Host's inbox says so, and shows the most urgent thing", () => {
  assert.equal(state(task("asks", "blocked"), item("approve_design"), item("question")), "question");
  assert.equal(state(task("working", "blocked"), item("approve_design")), "approve_design");
  assert.equal(state(task("done", "done"), item("branch")), "branch");
  assert.equal(state({ ...task("done", "done"), stage: "on_its_way" }, item("pull_request")), "pull_request");
  assert.equal(state(task("result"), item("question", "waiting")), "waiting", "the page does not decide it by itself");
});

test("a result that is with the Lead needs nothing from the owner, and the task says so", () => {
  const items = [item("result", "waiting")];
  assert.equal(state(task("result"), ...items), "waiting");
  assert.equal(inWords(task("result"), "waiting", items), "The Lead is looking at a result");
  assert.equal(state(task("result"), item("result")), "result");
});

test("a worker that Orchard cannot see is still at work, and needs the owner only once the inbox says so", () => {
  const seen = task("done", "working");
  const lost = { ...seen, phases: seen.phases.map((phase) => (phase.status === "working" ? { ...phase, unseen: { since: "2026-12-22T09:00:00Z", why: "Dark." } } : phase)) };
  assert.equal(state(lost, item("working", "working")), "working");
  assert.deepEqual(unseenIn(lost, "working", []).unseen.map(({ id }) => id), ["t-1"]);
  assert.deepEqual(unseenIn(seen, "working", []).unseen, []);
  const asks = [{ ...item("unseen"), phaseId: "t-1" }];
  assert.equal(state(lost, ...asks), "unseen");
  assert.equal(inWords(lost, "unseen", asks), "Phase 1: working");
  assert.equal(unseenIn(lost, "unseen", asks).unseen.length, 1);
  // What else the task asks says nothing about its worker.
  assert.deepEqual(unseenIn(lost, "approve_design", [item("approve_design")]).unseen, []);
});

test("a worker that waits for room on the disk is at work, and the list says what for", () => {
  const seen = task("done", "working");
  const waits = { ...seen, phases: seen.phases.map((phase) => (phase.status === "working" ? { ...phase, noRoom: "The disk has 3.1 GB free." } : phase)) };
  assert.equal(state(waits, item("working", "working")), "working");
  assert.equal(inWords(waits, "working", []), "Phase 1: waiting for room on the disk");
  assert.equal(inWords(seen, "working", []), "Phase 1: working");
});

test("a task stands under its initiative, and under its project if that is complete and the task still needs the owner", () => {
  const one = { id: "i", projectId: "p" } as InitiativeSummary, over = { ...one, confirmedAt: "2026-12-22T10:00:00Z" };
  const its = { ...task("done"), initiativeId: "i" };
  assert.equal(homeOf(task("done"), "done", [one]), "p");
  assert.equal(homeOf(its, "done", [one]), "i");
  assert.equal(homeOf(its, "done", [over]), undefined);
  assert.equal(homeOf(its, "branch", [over]), "p", "what needs the owner is always listed");
  assert.equal(homeOf(its, "dropped", [one]), undefined);
  assert.equal(homeOf(its, "done", []), "p", "the list of initiatives can be behind that of the tasks");
  assert.equal(homeOf(its, "done", [{ ...one, projectId: "other" }]), "p");
  assert.equal(homeOf(its, "branch", undefined), "p", "also before the initiatives are known");
  assert.equal(homeOf(its, "done", undefined), undefined);
});

test("a task that needs nothing is working, accepted and not finished, waiting or done, and only the Host says that it is done", () => {
  assert.equal(state(task("done", "working"), item("working", "working")), "working");
  assert.equal(state(task("asks", "blocked"), item("question", "waiting")), "waiting", "the Lead looks at it");
  assert.equal(state(task("done", "blocked")), "waiting");
  assert.equal(state({ ...task("done", "working"), stage: "dropped" }), "dropped", "whatever its phases still say");
  const accepted = (stage: TaskSummary["stage"]) => state({ ...task("done", "done"), stage }, item("done", "settled"), item("lead_answered", "settled"));
  assert.equal(accepted("on_its_way"), "on_its_way", "nobody said that it is merged");
  assert.equal(accepted("done"), "done");
  assert.deepEqual([groupOf("on_its_way", []), groupOf("working", []), groupOf("waiting", [])], ["working", "working", "waiting"], "both are listed as working");
  const rests = [{ ...item("waiting", "waiting"), detail: "Nobody works on it." }];
  const open = { ...task("done", "done"), stage: "on_its_way" as const };
  assert.deepEqual([state(open, ...rests), groupOf("on_its_way", rests)], ["on_its_way", "waiting"], "nobody is at it, and the Host says so");
  assert.equal(groupOf("on_its_way", [item("to_open", "paused")]), "waiting");
  assert.equal(state(open, item("to_open")), "to_open");
  assert.equal(groupOf("to_open", [item("to_open")]), "needs");
  assert.equal(inWords(open, "to_open", [item("to_open")]), "Pull request to open");
  assert.equal(inWords({ ...open, phases: [open.phases[0]!, { ...open.phases[1]!, status: "left_out" }] }, "to_open", [item("to_open")]), "Accepted, without Phase 1: pull request to open");
});

test("only the inbox says that a Lead needs the owner, and that comes before its work", () => {
  const projects = [{ id: "p", lead: { status: "working" } }, { id: "q", lead: { status: "stopped" } }] as Parameters<typeof leadIs>[0]["projects"];
  const inbox = { leads: [], proposals: [] };
  assert.equal(leadIs({ projects, inbox }, "p"), "working");
  assert.equal(leadIs({ projects, inbox }, "q"), undefined);
  assert.equal(leadIs({ projects, inbox: { ...inbox, leads: ["p"] } }, "p"), "needs");
  assert.equal(leadIs({ projects, inbox: { ...inbox, proposals: [{ projectId: "q" }] } }, "q"), "needs");
  assert.equal(leadIs({ projects: undefined, inbox: undefined }, "p"), undefined);
});

test("what goes back by itself is never called a ready result, and needs nobody", () => {
  const says = "Unit tests failed. The work goes back by itself.";
  const of = task("result", "blocked");
  const items: InboxItem[] = [{ ...item("waiting", "working"), phaseId: "t-0", detail: says }];
  assert.equal(state(of, ...items), "working", "Orchard is at it, on its page as in the lists");
  assert.equal(inWords(of, "working", items), says);
  assert.equal(groupOf("working", items), "working");
  const beside = { ...of, phases: [of.phases[0]!, { ...of.phases[1]!, status: "working" as const }] };
  assert.equal(inWords(beside, "working", items), "Phase 1: working", "an agent at work comes first");
});

test("each dot of a task has a shape of its own, so its color is never the only difference", () => {
  const shape = (status: "done" | "working" | "waits", needs = false) => phaseDot({ id: "p", status } as Parameters<typeof phaseDot>[0], new Set(needs ? ["p"] : [])).replace(/-(done|working|needs)\b(-fill)?/g, "");
  const all = [shape("done"), shape("working"), shape("waits"), shape("done", true)];
  assert.equal(new Set(all).size, all.length, all.join(" | "));
});

test("threads group into your turn, working, waiting, snoozed and settled, and what needs the owner is never folded", () => {
  type Shape = Pick<Thread, "id" | "place" | "status" | "waits" | "isEnding" | "unread" | "back"> & { run?: Pick<Thread["run"], "closing" | "ending"> };
  const thread = (more: Partial<Shape> = {}): Shape => ({
    id: "h", place: "yours", status: "idle", isEnding: false, unread: false, ...more,
  });
  assert.equal(threadGroup(thread()), "yours");
  assert.equal(threadGroup(thread({ place: "working", status: "working" })), "working");
  assert.equal(threadGroup(thread({ status: "working" })), "working");
  assert.equal(threadGroup(thread({ isEnding: true })), "waiting", "cleaning up after a run waits for Orchard, not the owner");
  assert.equal(threadGroup(thread({ isEnding: true, run: { ending: "finished" } })), "waiting");
  assert.equal(threadGroup(thread({ isEnding: true, run: { ending: "stopped" } })), "waiting");
  assert.equal(threadGroup(thread({ run: { closing: true, ending: "stopped" } })), "waiting");
  assert.equal(threadGroup(thread({ place: "waiting" as Thread["place"] })), "waiting");
  for (const ending of ["failed", "lost", "asked"] as const) {
    assert.equal(threadGroup(thread({ isEnding: true, run: { ending } })), "yours", `a ${ending} run stays in sight while cleaning up`);
    assert.equal(threadGroup(thread({ run: { closing: true, ending } })), "yours", `a closing ${ending} run stays in sight`);
  }
  assert.equal(threadGroup(thread({ isEnding: true, unread: true })), "yours", "an unread answer stays in sight");
  assert.equal(threadGroup(thread({ isEnding: true, back: "2026-12-28T10:00:00Z" })), "yours", "a thread back from snooze stays in sight");
  assert.equal(threadGroup(thread({ place: "snoozed" })), "snoozed");
  assert.equal(threadGroup(thread({ place: "settled" })), "settled");
  for (const folded of [
    thread({ place: "working", status: "working" }),
    thread({ isEnding: true, run: { ending: "stopped" } }),
    thread({ place: "waiting" as Thread["place"] }),
    thread({ place: "snoozed" }),
    thread({ place: "settled" }),
  ]) {
    assert.equal(threadGroup({ ...folded, waits: "2026-12-28T10:00:00Z" }), "yours", "a waiting message of the owner is never folded");
    assert.equal(threadGroup(folded, ["h"]), "yours", "a thread in the owner's inbox is never folded");
  }
});

test("thread state words use the agreed vocabulary", () => {
  const base = { place: "yours" as const, status: "idle" as const, isEnding: false, unread: false };
  assert.equal(threadWord({ ...base, waits: "2026-12-28T10:00:00Z" }), "Your message waits");
  assert.equal(threadWord({ ...base, place: "working", status: "working" }), "Working");
  assert.equal(threadWord({ ...base, isEnding: true, run: { ending: "finished" } }), "Waiting");
  assert.equal(threadWord({ ...base, isEnding: true, run: { ending: "stopped" } }), "Waiting");
  for (const ending of ["failed", "lost", "asked"] as const) {
    assert.equal(threadWord({ ...base, isEnding: true, run: { ending } }), undefined, `a ${ending} run does not read as Waiting`);
    assert.equal(threadWord({ ...base, run: { closing: true, ending } }), undefined, `a closing ${ending} run does not read as Waiting`);
  }
  assert.equal(threadWord({ ...base, unread: true }), "New answer");
  assert.equal(threadWord({ ...base, back: "2026-12-28T10:00:00Z" }), "Back from a snooze");
  assert.equal(threadWord(base), undefined);
  assert.equal(threadWord({ ...base, place: "snoozed" }), undefined);
  assert.equal(threadWord({ ...base, place: "settled" }), undefined);
});
