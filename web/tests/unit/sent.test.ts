// Guards tap, data: what a tap sent takes only its own words along, and nothing that was written since
import assert from "node:assert/strict";
import { test } from "node:test";
import { Host } from "../../src/api/host.ts";
import { giveBack, letGo, sentAway, startOf, tappedOf } from "../../src/talk/sent.ts";

const KEY = "new task";
const TAP = tappedOf(KEY);
const project = { name: "Tower", folder: "/tower" };
const [mine, other] = [{ agent: "codex" }, { name: "Bells" }];

/** What is there after a tap that took these words and this start, if `since` happened before its end is known. */
function after(end: (host: Host, key: string, tap: string) => void, words: string | undefined, start: object | undefined, since: (host: Host) => void = () => {}) {
  const host = new Host();
  host.setDraft(KEY, words);
  host.setDraft(startOf(KEY), start);
  const tapped = { body: { text: words, project } };
  host.setDraft(TAP, tapped);
  since(host);
  host.setDraft(TAP, { ...tapped }); // The very same one again changes nothing about that.
  end(host, KEY, TAP);
  assert.equal(host.draft(TAP), undefined);
  return [host.draft(KEY), host.draft(startOf(KEY))];
}

test("what arrived takes its own words and choices along, and nothing that was written since", () => {
  assert.deepEqual(after(sentAway, " Paint\n", mine), [undefined, undefined]);
  assert.deepEqual(after(sentAway, undefined, mine), [undefined, undefined], "a draft can go without words");
  assert.deepEqual(after(sentAway, "Paint", mine, (host) => host.setDraft(KEY, "Ring")), ["Ring", mine], "they go on with what was chosen");
  assert.deepEqual(after(sentAway, "Paint", mine, (host) => host.setDraft(KEY, "Paint")), ["Paint", mine], "the same words are written anew too");
  assert.deepEqual(after(sentAway, "Paint", mine, (host) => host.setDraft(startOf(KEY), other)), [undefined, other]);
  const host = new Host();
  host.setDraft(KEY, "Paint");
  sentAway(host, KEY, TAP);
  assert.equal(host.draft(KEY), "Paint", "no tap took it");
});

test("another tap takes along what is there by then", () => {
  assert.deepEqual(after(sentAway, "Paint", mine, (host) => { host.setDraft(KEY, "Ring"); host.setDraft(TAP, { body: { text: "Ring" } }); host.setDraft(TAP, { body: { text: "Paint", project } }); }), [undefined, undefined]);
});

test("letting go of a tap keeps the folder that was sent, but not in place of what was chosen since", () => {
  const go = (host: Host) => letGo(host, KEY);
  assert.deepEqual(after(go, "Paint", mine), ["Paint", { ...mine, ...project }]);
  assert.deepEqual(after(go, "Paint", undefined), ["Paint", project]);
  assert.deepEqual(after(go, "Paint", mine, (host) => host.setDraft(startOf(KEY), other)), ["Paint", other]);
  assert.deepEqual(after(go, "Paint", undefined, (host) => host.setDraft(KEY, "Ring")), ["Ring\n\nPaint", project]);
});

test("letting go returns the prompt alone, without the project context, checkout folder or default thread message", () => {
  const host = new Host();
  host.setDraft(TAP, { prompt: "Paint", body: { text: "Paint\n\nUse blue", project: { ...project, checkout: { git: "/repo", base: "main", checks: [] } } } });
  host.setDraft(KEY, "Ring");
  letGo(host, KEY);
  assert.equal(host.draft(KEY), "Ring\n\nPaint");
  assert.deepEqual(host.draft(startOf(KEY)), { name: project.name });
  giveBack(host, KEY, { prompt: "", text: "Read the thread" });
  assert.equal(host.draft(KEY), "Ring\n\nPaint");
});

test("what a lost tap said about an initiative comes back only where nothing stands now", () => {
  const key = "new initiative", tap = tappedOf(key), host = new Host();
  const aim = { goal: "Calm nights", name: "Rest", reachedWhen: "No call.", wantedBy: "2027-01-31" };
  host.setDraft(key, { goal: "Fewer bells", reachedWhen: "Nobody hears one.", wantedBy: "" });
  giveBack(host, key, { text: "Calm nights", newInitiative: aim });
  assert.deepEqual(host.draft(key), { ...aim, goal: "Fewer bells\n\nCalm nights", reachedWhen: "Nobody hears one." });
  host.setDraft(tap, { body: { text: "Calm nights", newInitiative: aim } });
  giveBack(host, key, { text: "Calm nights", newInitiative: aim });
  assert.equal(host.wentWith(key, tap), true, "all of it is there, so nobody wrote it");
  giveBack(host, key, { text: "Quiet" });
  assert.equal(host.wentWith(key, tap), false);
});

test("words that are given back and stand there still go with the tap if it arrives after all", () => {
  const host = new Host();
  host.setDraft(KEY, "Paint\n");
  host.setDraft(TAP, { body: { text: "Paint" } });
  giveBack(host, KEY, { text: "Paint" });
  sentAway(host, KEY, TAP);
  assert.equal(host.draft(KEY), undefined);
});
