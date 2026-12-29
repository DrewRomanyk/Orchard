import assert from "node:assert/strict";
import { test } from "node:test";
import { Host } from "../../src/api/host.ts";
import { letGo, sentAway, startOf, tappedOf } from "../../src/talk/sent.ts";

const KEY = "new task";
const TAP = tappedOf(KEY);
const project = { name: "Tower", folder: "/tower" };

/** What is there after a tap with these words and this start, if the page has those of another window by now. */
function after(end: (host: Host) => void, words: string | undefined, start: object | undefined, tapped: object | undefined) {
  const host = new Host();
  host.setDraft(KEY, words);
  host.setDraft(startOf(KEY), start);
  host.setDraft(TAP, { body: { text: "Paint the tower", project }, start: tapped });
  end(host);
  assert.equal(host.draft(TAP), undefined);
  return [host.draft(KEY), host.draft(startOf(KEY))];
}

test("what arrived takes its own words and choices along, and nothing of another window", () => {
  const sent = (host: Host) => sentAway(host, KEY, TAP, "Paint the tower");
  const [mine, other] = [{ name: "Tower" }, { name: "Bells" }];
  assert.deepEqual(after(sent, " Paint the tower\n", mine, mine), [undefined, undefined]);
  assert.deepEqual(after(sent, "Ring only by day", other, mine), ["Ring only by day", other]);
  assert.deepEqual(after(sent, undefined, other, undefined), [undefined, other], "a name without words is something too");
  assert.deepEqual(after((host) => sentAway(host, KEY, TAP), "Ring only by day", undefined, undefined), ["Ring only by day", undefined], "a draft can go without words");
});

test("letting go of a tap keeps the folder that was sent, but not in place of what another window chose", () => {
  const go = (host: Host) => letGo(host, KEY);
  const agent = { accountId: "codex" };
  assert.deepEqual(after(go, "Paint the tower", { agent }, { agent }), ["Paint the tower", { agent, ...project }]);
  assert.deepEqual(after(go, "Paint the tower", undefined, undefined), ["Paint the tower", project]);
  assert.deepEqual(after(go, "Ring only by day", { name: "Bells" }, { agent }), ["Ring only by day", { name: "Bells" }]);
});
