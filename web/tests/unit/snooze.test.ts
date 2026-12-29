// Guards nothing
import assert from "node:assert/strict";
import test from "node:test";
import { lastDay, laterFrom, timeOn, TIMES } from "../../src/ui/snooze.ts";

const typedAs = (at: Date) => new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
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

test("every time of the last day is one that the Host takes", () => {
  const { TZ } = process.env;
  try {
    // In the second one the clocks change between the two.
    for (const [zone, from] of [["Europe/Berlin", "2026-12-23T00:10"], ["America/Chicago", "2027-11-06T00:20"]] as const) {
      process.env.TZ = zone;
      const now = new Date(from);
      const last = timeOn(lastDay(now), TIMES.at(-1)!);
      const ahead = (last.getTime() - now.getTime()) / (24 * 60 * 60 * 1000);
      assert.ok(ahead > 364 && ahead < 366, `${zone}: ${ahead}`);
    }
  } finally {
    if (TZ === undefined) delete process.env.TZ;
    else process.env.TZ = TZ;
  }
  const now = new Date("2026-12-23T00:10");
  assert.equal(typedAs(timeOn(now, 16 * 60 + 30)), "2026-12-23T16:30");
});
