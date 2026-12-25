import assert from "node:assert/strict";
import { test } from "node:test";
import { recipe } from "../src/bread.js";

test("half a kilo of flour is one loaf", () => {
  assert.deepEqual(recipe(500), { flour: 500, water: 350, salt: 10, yeast: 3.5 });
});
