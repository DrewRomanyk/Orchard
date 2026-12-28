import assert from "node:assert/strict";
import { test } from "node:test";
import type { Fate, LeadMessage } from "../../src/api/types.ts";
import { atBeginning, joinMessages, leftWaiting, prepend } from "../../src/talk/history.ts";

function message(n: number): LeadMessage {
  return { n, from: "owner", by: "Owner", at: "2026-01-01T00:00:00Z", text: String(n), state: "waits", marks: [] };
}

test("an older page arriving after a live update keeps the displaced message and the latest state", () => {
  const initial = [message(3), message(4)];
  const answered: LeadMessage = { ...message(4), state: "answered" };
  const updated = joinMessages(initial, [answered, message(5)]);
  assert.deepEqual(prepend(updated, [message(1), message(2)]),
    [message(1), message(2), message(3), answered, message(5)]);
});

test("repeating a page does not duplicate messages or invent a state", () => {
  const reply: LeadMessage = { n: 1, from: "lead", by: "Lead", at: "", text: "Hello", marks: [] };
  assert.deepEqual(joinMessages([reply, message(2)], [reply]), [reply, message(2)]);
});

test("a disjoint live window drops unreachable history and offers another page", () => {
  const newest = Array.from({ length: 100 }, (_, i) => message(500 + i * 3));
  assert.deepEqual(joinMessages([message(7), message(10)], newest), newest);
  assert.equal(atBeginning(newest), false);
});

test("only a short page proves the beginning regardless of message numbers", () => {
  assert.equal(atBeginning(Array.from({ length: 100 }, (_, i) => message(1 + i * 4))), false);
  assert.equal(atBeginning([message(80)]), true);
});

test("only a message that waited among the newest and is gone from them makes the page read the older ones anew", () => {
  const fated = (n: number, state: Fate["state"]): LeadMessage => ({ ...message(n), fate: { state, mayChange: false, mayTakeBack: false } });
  assert.equal(leftWaiting([fated(1, "waits"), message(2)], [message(2), message(3)]), true);
  assert.equal(leftWaiting([fated(1, "read"), fated(2, "waits")], [fated(2, "got"), message(3)]), false);
});
