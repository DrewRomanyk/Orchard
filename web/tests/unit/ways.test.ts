// Guards tap: a tap or a key sends in the way that the owner chose or lets the words wait, and never interrupts in its place
import assert from "node:assert/strict";
import { test } from "node:test";
import { otherWay, usualWay } from "../../src/talk/way.ts";

test("where the usual way cannot be done, the words wait, and nobody is interrupted in its place", () => {
  const only = (...can: string[]) => (way: string) => way === "queue" || can.includes(way);
  assert.equal(usualWay("steer", only("steer", "interrupt")), "steer");
  assert.equal(usualWay("steer", only("interrupt")), "queue");
  assert.equal(usualWay("interrupt", only("steer")), "queue");
  assert.equal(usualWay("queue", only("steer", "interrupt")), "queue");
});

test("the longer key does the other one of Steer and Interrupt, and steers for whoever usually queues", () => {
  assert.deepEqual((["steer", "interrupt", "queue"] as const).map(otherWay), ["interrupt", "steer", "steer"]);
});
