import assert from "node:assert/strict";
import { test } from "node:test";
import { book, freePlaces } from "../src/bookings.js";

const YOGA = { id: "yoga", places: 2 };

test("a booking takes one place", () => {
  const bookings = [];
  book(bookings, YOGA, "ana");
  assert.equal(freePlaces(YOGA, bookings), 1);
});

test("nobody gets two places in one class", () => {
  const bookings = [{ classId: "yoga", member: "ana" }];
  assert.throws(() => book(bookings, YOGA, "ana"), /already/);
});

test("a full class takes nobody", () => {
  const bookings = [{ classId: "yoga", member: "ana" }, { classId: "yoga", member: "ben" }];
  assert.throws(() => book(bookings, YOGA, "cleo"), /full/);
});
