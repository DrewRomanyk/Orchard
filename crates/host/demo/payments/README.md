# ridgeline-payments

What the gyms take and give back. All amounts are whole cents.

- `src/ledger.js` keeps every movement twice, so what one side gives the other one gets.
- `src/charges.js` takes money for a booking or a pass.
- `src/refunds.js` gives it back.

`node --test` runs the tests. `node scripts/ledger-balances.js` adds up a real week without names, and has to end at zero.
