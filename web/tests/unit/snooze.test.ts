import assert from "node:assert/strict";
import test from "node:test";
import { chosenTime, laterFrom, typedAs } from "../../src/ui/snooze.ts";

const at = (text: string) => typedAs(new Date(text));
const offers = (now: string) => laterFrom(new Date(now)).map(({ name, at }) => `${name} ${typedAs(at)}`);

test("the usual times are later today, tomorrow at nine and the next Monday at nine", () => {
  // A Wednesday.
  assert.deepEqual(offers("2026-12-23T10:20"), ["Later today 2026-12-23T14:00", "Tomorrow morning 2026-12-24T09:00", "Next week 2026-12-28T09:00"]);
  assert.equal(offers("2026-12-23T10:00")[0], "Later today 2026-12-23T13:00");
  // In the evening there is no later today, and shortly after midnight tomorrow is still the next day.
  for (const late of ["2026-12-23T20:01", "2026-12-23T21:00", "2026-12-23T23:59"]) assert.equal(offers(late)[0], "Tomorrow morning 2026-12-24T09:00", late);
  assert.equal(offers("2026-12-24T00:30")[1], "Tomorrow morning 2026-12-25T09:00");
});

test("next week is never tomorrow and never today", () => {
  assert.equal(offers("2026-12-27T10:00").at(-1), "Next week 2027-01-04T09:00", "on a Sunday");
  assert.equal(offers("2026-12-28T08:00").at(-1), "Next week 2027-01-04T09:00", "on a Monday morning");
  assert.equal(offers("2026-12-26T10:00").at(-1), "Next week 2026-12-28T09:00", "on a Saturday");
});

test("a chosen time lies ahead, and at most a year", () => {
  const now = new Date("2026-12-23T10:20");
  assert.equal(chosenTime("", now), "Choose a day and a time.");
  assert.equal(chosenTime("2026-12-23T10:20", now), "This time is over already.");
  assert.equal(chosenTime("2028-01-01T10:20", now), "That is more than a year from now.");
  assert.equal(at("2026-12-23T10:21"), typedAs(chosenTime("2026-12-23T10:21", now) as Date));
});
