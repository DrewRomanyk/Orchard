import assert from "node:assert/strict";
import { test } from "node:test";
import { balance, write } from "../src/ledger.js";

test("what one side gives the other one gets", () => {
  const ledger = [];
  write(ledger, { from: "card:c-1", to: "gyms", cents: 1900, why: "Day pass" });
  assert.equal(balance(ledger, "gyms"), 1900);
  assert.equal(balance(ledger, "card:c-1"), -1900);
});

test("half a cent is no amount", () => {
  assert.throws(() => write([], { from: "a", to: "b", cents: 0.5, why: "" }), /whole number/);
});
