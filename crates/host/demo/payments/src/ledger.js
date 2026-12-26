/** Writes one movement of money. Nothing is ever changed or removed afterwards. */
export function write(ledger, { from, to, cents, why }) {
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error("An amount is a whole number of cents above zero.");
  const line = { n: ledger.length + 1, from, to, cents, why };
  ledger.push(line);
  return line;
}

export function balance(ledger, account) {
  return ledger.reduce((sum, { from, to, cents }) => sum + (to === account ? cents : 0) - (from === account ? cents : 0), 0);
}
