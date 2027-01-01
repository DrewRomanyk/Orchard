// Guards nothing
import assert from "node:assert/strict";
import { test } from "node:test";
import type { LeftOf } from "../../src/api/types.ts";
import { age, amountLeft, looksAgain, lowest, paceNow, stillLeft } from "../../src/screens/whatIsLeft.ts";

const READ = "2026-12-24T21:30:00Z";
const at = (time: string) => Date.parse(`2026-12-${time}:00Z`);
const limit = (name: string, left: number, resets?: string, of?: string): LeftOf => ({
  name, left, ...(resets !== undefined && { resets: `2026-12-${resets}:00Z` }), ...(of !== undefined && { of }),
});
const names = (limits: LeftOf[]) => limits.map(({ of, name }) => `${of ?? "-"} ${name}`);

test("one limit counts for each group, whichever the tool names first", () => {
  const weekly = limit("Weekly", 11, "29T01:42", "Gemini"), hours = limit("Five hours", 81, "25T09:34", "Gemini");
  const other = limit("Weekly", 100, undefined, "Others");
  assert.deepEqual(names(lowest([weekly, hours, other])), ["Gemini Weekly", "Others Weekly"]);
  assert.deepEqual(names(lowest([hours, other, weekly])), ["Gemini Weekly", "Others Weekly"]);
  assert.deepEqual(names(lowest([limit("Five hours", 40, "25T09:34"), limit("Weekly", 40, "29T01:42")])), ["- Weekly"]);
  assert.deepEqual(lowest([]), []);
});

test("a number is gone once its limit started again, and the next one counts", () => {
  const limits = [limit("Five hours", 3, "24T22:00"), limit("Weekly", 42, "29T01:42"), limit("Monthly", 60)];
  const read = { limits, more: false, reading: false, readAt: READ };
  assert.deepEqual(names(stillLeft(read, at("24T21:59"))), ["- Five hours", "- Weekly", "- Monthly"]);
  assert.deepEqual(names(stillLeft(read, at("24T22:00"))), ["- Weekly", "- Monthly"]);
  assert.deepEqual(names(stillLeft(read, at("30T00:00"))), ["- Monthly"]);
  // It was over already when the tool said this number. What that means is the tool's affair, and nobody asks it over and over.
  const odd = { ...read, limits: [limit("Weekly", 42, "24T21:00")] };
  assert.deepEqual(names(stillLeft(odd, at("24T21:31"))), ["- Weekly"]);
  assert.equal(looksAgain(odd), at("24T21:40"));
});

test("a page looks once more after the first limit started again or once the reading is old, and not sooner than the Host does", () => {
  const read = (...limits: LeftOf[]) => ({ limits, more: false, reading: false, readAt: READ });
  assert.equal(looksAgain(read(limit("Weekly", 42, "29T01:42"), limit("Five hours", 3, "24T21:35"))), at("24T21:35") + 1000);
  // Five seconds after the reading.
  assert.equal(looksAgain(read({ name: "Five hours", left: 3, resets: "2026-12-24T21:30:05Z" })), at("24T21:31") + 1000);
  assert.equal(looksAgain(read(limit("Monthly", 60))), at("24T21:40"), "an old reading is worth a new one");
  assert.equal(looksAgain({ limits: [], more: false, reading: true }), undefined);
});

test("a pace is gone once its reading is old, and while nobody knows the time", () => {
  const pace = { is: "over", even: 40 } as const;
  const one = { ...limit("Weekly", 11, "29T01:42"), pace };
  for (const now of ["24T21:30", "24T21:39"]) assert.equal(paceNow(one, READ, at(now)), pace);
  // An answer says its time in whole seconds, and a reading with its thousandths.
  assert.equal(paceNow(one, READ, at("24T21:30") - 999), pace);
  for (const now of ["24T21:29", "24T21:40", "30T00:00"]) assert.equal(paceNow(one, READ, at(now)), undefined);
  assert.equal(paceNow(one, READ, undefined), undefined);
  assert.equal(paceNow(limit("Weekly", 11), READ, at("24T21:30")), undefined);
});

test("a reading says how old it is only once it is old", () => {
  for (const new_ of ["24T21:29", "24T21:30", "24T21:31", "24T21:39"]) assert.equal(age(READ, at(new_)), undefined);
  assert.equal(age(READ, at("24T21:40")), "10 minutes ago");
  assert.equal(age(READ, at("24T23:45")), "2 hours ago");
});

test("the words and the bar show the same remainder without supplying a start decision", () => {
  const requests = (used: string, total: string) => amountLeft({ used, total, unit: "requests" });
  assert.deepEqual(amountLeft({ used: "89", total: "100", unit: "%" }), { words: "11% left", share: 11 });
  for (const [used, total, share] of [["5", "20", 75], ["0.3", "1", 70], ["200", "500", 60], ["22", "20", 0]] as const) {
    assert.deepEqual(amountLeft({ used, total, unit: "%" }), { words: `${share}% left`, share });
  }
  assert.deepEqual(requests("120", "100"), { words: "0 of 100 requests left", share: 0 });
  for (const unknown of ["-1", "1.7e308", "1e-309", "1e1000", "9".repeat(301)]) {
    assert.deepEqual(requests(unknown, "100"), { words: "Used Unknown · Total 100 · Unit requests" });
    assert.deepEqual(requests("2", unknown), { words: "2 requests used · Total Unknown" });
  }
  assert.deepEqual(requests("0", "100"), { words: "100 of 100 requests left", share: 100 });
  assert.deepEqual(requests("0.1", "0.3"), { words: "0.2 of 0.3 requests left", share: 66.6666 });
  assert.deepEqual(requests("1e-3", "0.001"), { words: "0 of 0.001 requests left", share: 0 });
  assert.deepEqual(requests("1", "9007199254740994").words, "9007199254740993 of 9007199254740994 requests left");
  assert.deepEqual(requests("0", "0"), { words: "0 of 0 requests left" });
  assert.deepEqual(amountLeft({ used: "340", unit: "requests" }), { words: "340 requests used · Total Unknown" });
  assert.deepEqual(amountLeft({ total: "30" }), { words: "Used Unknown · Total 30 · Unit Unknown" });
  assert.deepEqual(lowest([{ used: "100", total: "100", unit: "%" }]), []);
});
