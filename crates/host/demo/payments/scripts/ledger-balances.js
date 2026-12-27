// Adds up a week as it was, without names. Money that one side gives has to arrive at the other one.
import { readFileSync } from "node:fs";
import { balance, write } from "../src/ledger.js";

const ledger = [];
for (const line of JSON.parse(readFileSync("fixtures/week.json", "utf8"))) write(ledger, line);
const accounts = [...new Set(ledger.flatMap(({ from, to }) => [from, to]))];
const sum = accounts.reduce((all, account) => all + balance(ledger, account), 0);
console.log(`${ledger.length} movements between ${accounts.length} accounts. The sum is ${sum}.`);
process.exitCode = sum === 0 ? 0 : 1;
