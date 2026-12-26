import assert from "node:assert/strict";
import { test } from "node:test";
import { CLASSES, GYMS, nextTime, thisWeek } from "../src/timetable.js";

const MONDAY = new Date(2027, 0, 4, 12, 0);

test("a class later today is today", () => {
  assert.deepEqual(nextTime({ day: 1, at: "18:00" }, MONDAY), new Date(2027, 0, 4, 18, 0));
});

test("a class that has begun is in a week", () => {
  assert.deepEqual(nextTime({ day: 1, at: "12:00" }, MONDAY), new Date(2027, 0, 11, 12, 0));
});

test("the next class comes first", () => {
  assert.equal(thisWeek(MONDAY)[0].id, "harbor-intro");
});

test("the list has the classes of all three gyms", () => {
  assert.deepEqual(GYMS, ["Harbor Street", "North Quay", "Mill Road"]);
  assert.equal(thisWeek(MONDAY).length, CLASSES.length);
});
