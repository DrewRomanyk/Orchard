import assert from "node:assert/strict";
import { test } from "node:test";
import { Host } from "../../src/api/host.ts";
import { letGo, sentAway, startNow, startOf, tappedOf } from "../../src/talk/sent.ts";

const KEY = "new task";
const TAP = tappedOf(KEY);
const project = { name: "Tower", folder: "/tower" };

/** What is there after a tap with these words and this start, if the page has those of another window by now. */
function after(end: (host: Host) => void, words: string | undefined, start: object | undefined, tapped: object | null | "nobody said") {
  const host = new Host();
  host.setDraft(KEY, words);
  host.setDraft(startOf(KEY), start);
  host.setDraft(TAP, { body: { text: "Paint the tower", project }, ...(tapped !== "nobody said" && { start: tapped }) });
  end(host);
  assert.equal(host.draft(TAP), undefined);
  return [host.draft(KEY), host.draft(startOf(KEY))];
}

test("what arrived takes its own words and choices along, and nothing of another window", () => {
  const sent = (host: Host) => sentAway(host, KEY, TAP, "Paint the tower");
  const [mine, other] = [{ name: "Tower" }, { name: "Bells" }];
  assert.deepEqual(after(sent, " Paint the tower\n", mine, mine), [undefined, undefined]);
  assert.deepEqual(after(sent, "Ring only by day", other, mine), ["Ring only by day", other]);
  assert.deepEqual(after(sent, "Ring only by day", mine, mine), ["Ring only by day", mine], "the other words are for the same project");
  assert.deepEqual(after(sent, undefined, mine, mine), [undefined, undefined], "the words are gone already");
  assert.deepEqual(after(sent, undefined, other, null), [undefined, other], "a name without words is something too");
  assert.deepEqual(after((host) => sentAway(host, KEY, TAP), "Ring only by day", undefined, null), ["Ring only by day", undefined], "a draft can go without words");
});

test("letting go of a tap keeps the folder that was sent, but not in place of what another window chose", () => {
  const go = (host: Host) => letGo(host, KEY);
  const agent = { accountId: "codex" };
  assert.deepEqual(after(go, "Paint the tower", { agent }, { agent }), ["Paint the tower", { agent, ...project }]);
  assert.deepEqual(after(go, "Paint the tower", undefined, null), ["Paint the tower", project]);
  assert.deepEqual(after(go, "Ring only by day", { name: "Bells" }, { agent }), ["Ring only by day", { name: "Bells" }]);
});

test("a tap from before the update does not say what was chosen then, so what is there was", () => {
  const [mine, agent] = [{ name: "Tower" }, { accountId: "codex" }];
  assert.deepEqual(after((host) => sentAway(host, KEY, TAP, "Paint the tower"), "Paint the tower", mine, "nobody said"), [undefined, undefined]);
  assert.deepEqual(after((host) => letGo(host, KEY), "Paint the tower", { agent }, "nobody said"), ["Paint the tower", { agent, ...project }]);
});

test("a tap keeps what was chosen, and also that nothing was", () => {
  const host = new Host();
  assert.equal(startNow(host, KEY), null);
  host.setDraft(startOf(KEY), { name: "Tower" });
  assert.deepEqual(startNow(host, KEY), { name: "Tower" });
});
