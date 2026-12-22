import assert from "node:assert/strict";
import { test } from "node:test";
import { duration } from "../src/duration.js";
import { isOver } from "../src/timer.js";

test("a duration has minutes and seconds", () => {
  assert.equal(duration(245), "4:05");
});

test("a timer ends on time", () => {
  assert.equal(isOver({ endsAt: 10 }, 9), false);
  assert.equal(isOver({ endsAt: 10 }, 10), true);
});
