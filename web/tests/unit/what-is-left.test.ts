import assert from "node:assert/strict";
import { test } from "node:test";
import type { LeftOf } from "../../src/api/types.ts";
import { age, looksAgain, lowest, stillLeft } from "../../src/screens/whatIsLeft.ts";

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
  assert.equal(looksAgain(odd), undefined);
});

test("a page looks once more after the first limit started again, and not sooner than the Host does", () => {
  const read = (...limits: LeftOf[]) => ({ limits, more: false, reading: false, readAt: READ });
  assert.equal(looksAgain(read(limit("Weekly", 42, "29T01:42"), limit("Five hours", 3, "24T22:00"))), at("24T22:00") + 1000);
  // Five seconds after the reading.
  assert.equal(looksAgain(read({ name: "Five hours", left: 3, resets: "2026-12-24T21:30:05Z" })), at("24T21:31") + 1000);
  assert.equal(looksAgain(read(limit("Monthly", 60))), undefined);
  assert.equal(looksAgain({ limits: [], more: false, reading: true }), undefined);
});

test("a reading says how old it is, plainly after ten minutes", () => {
  assert.deepEqual(age(READ, at("24T21:30")), { ago: "just now", old: false });
  assert.deepEqual(age(READ, at("24T21:29")), { ago: "just now", old: false });
  assert.deepEqual(age(READ, at("24T21:31")), { ago: "1 minute ago", old: false });
  assert.deepEqual(age(READ, at("24T21:39")), { ago: "9 minutes ago", old: false });
  assert.deepEqual(age(READ, at("24T21:40")), { ago: "10 minutes ago", old: true });
  assert.deepEqual(age(READ, at("24T23:45")), { ago: "2 hours ago", old: true });
});
