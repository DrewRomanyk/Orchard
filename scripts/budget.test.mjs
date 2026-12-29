// Guards nothing
// node --test scripts/budget.test.mjs
// What finds time in a quick check, with times that are made up. check.test.mjs has what check.mjs makes of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ALWAYS, CHANGED, costsOfRust, fitting, GOAL, GUARD, LEAST, NEAREST, secondsLeft, shortestFirst, testList, UNTIMED } from "./budget.mjs";

test("what a change touched comes first, then what is near, the few that always run and the guards", () => {
  const some = [GUARD, ALWAYS, NEAREST, CHANGED].map(rank => ({ rank, seconds: 10 }));
  const ranks = seconds => [...fitting(some, seconds)].map(one => one.rank);
  assert.deepEqual([ranks(40), ranks(30), ranks(19), ranks(9)], [[CHANGED, NEAREST, ALWAYS, GUARD], [CHANGED, NEAREST, ALWAYS], [CHANGED], []]);
  const large = { rank: NEAREST, seconds: 50 }, small = { rank: GUARD, seconds: 5 };
  assert.deepEqual([...fitting([small, large], 20)], [small], "one that is too long takes the time of none behind it");
  const always = one => one.rank === CHANGED;
  assert.deepEqual([...fitting(some, 25, always)].map(one => one.rank), [CHANGED, NEAREST]);
  assert.deepEqual([...fitting(some, 5, always)].map(one => one.rank), [CHANGED], "it runs without time, and then nothing else does");
});

test("a check ends after ten minutes, but tests get their least time however long Cargo built", () => {
  assert(GOAL < 600);
  assert.equal(secondsLeft(100), GOAL - 100);
  assert.equal(secondsLeft(100, 50), GOAL - 100);
  assert.equal(secondsLeft(GOAL, GOAL), LEAST);
  assert.equal(secondsLeft(GOAL + 60, GOAL), LEAST - 60);
});

test("tests of Rust cost what they took here, each by the first that names it, and a new one something too", () => {
  const programs = [{ target: "one-tap", source: "journeys/one-tap.rs" }, { target: "orchard_core", source: "crates/core/src/lib.rs" }];
  const times = { "one-tap a": 4, "one-tap b": 2, "orchard_core way::c": 1, "orchard_core d": 7, "other e": 9 };
  const wants = [{ what: "journeys/one-tap.rs a", rank: CHANGED }, { what: "journeys/one-tap.rs new", rank: CHANGED }, { what: "crates/core/src/lib.rs way::*", rank: NEAREST }, { what: "journeys/one-tap.rs", rank: GUARD }];
  assert.deepEqual(costsOfRust(wants, programs, times), [{ rank: CHANGED, seconds: 4 }, { rank: GUARD, seconds: 2 }, { rank: NEAREST, seconds: 1 }, { rank: CHANGED, seconds: UNTIMED.rust }]);
  assert.deepEqual(shortestFirst(["orchard_core", "one-tap", "nobody-knows"], times), ["nobody-knows", "one-tap", "orchard_core"]);
});

test("a list for Playwright has the screen, the file below its folder and every title", () => {
  assert.equal(testList([{ project: "phone", file: "web/tests/browser/ask.spec.ts", titles: ["a group", "a tap"] }]), "[phone] › ask.spec.ts › a group › a tap\n");
});
