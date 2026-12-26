import { write } from "./ledger.js";

/** Puts the money on the member's credit, for the next class or pass. */
export function refund(ledger, charge, member, cents) {
  if (cents > charge.cents - charge.refunded) throw new Error("That is more than what is left of this payment.");
  charge.refunded += cents;
  return write(ledger, { from: "gyms", to: `credit:${member}`, cents, why: `Refund of ${charge.why}` });
}
