import { write } from "./ledger.js";

/** `card` is what the bank calls the card, never its number. */
export function charge(ledger, charges, { id, card, cents, why }) {
  write(ledger, { from: `card:${card}`, to: "gyms", cents, why });
  const one = { id, card, cents, why, refunded: 0 };
  charges.push(one);
  return one;
}
