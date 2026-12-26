import assert from "node:assert/strict";
import { test } from "node:test";
import { charge } from "../src/charges.js";
import { balance } from "../src/ledger.js";
import { refund } from "../src/refunds.js";

test("a refund is credit for the next class", () => {
  const [ledger, charges] = [[], []];
  const paid = charge(ledger, charges, { id: "p-1", card: "c-1", cents: 2400, why: "Lead climbing" });
  refund(ledger, paid, "m-204", 2400);
  assert.equal(balance(ledger, "credit:m-204"), 2400);
});

test("nobody gets back more than they paid", () => {
  const [ledger, charges] = [[], []];
  const paid = charge(ledger, charges, { id: "p-1", card: "c-1", cents: 2400, why: "Lead climbing" });
  refund(ledger, paid, "m-204", 2000);
  assert.throws(() => refund(ledger, paid, "m-204", 500), /more than what is left/);
});
