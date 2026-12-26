import assert from "node:assert/strict";
import { test } from "node:test";
import { dayPassPrice } from "../src/passes.js";

test("two adults and a child", () => {
  assert.equal(dayPassPrice(2, 1), 5000);
});
