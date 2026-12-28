// Stands before the kind's own program in the demo. It measures the made-up bookings up to now, or up to the moment
// that the file `clock` of the demo says, so the file has what a real shop would have written by then.
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = (name) => fileURLToPath(new URL(`../../${name}`, import.meta.url));
const read = (name) => { try { return readFileSync(at(name), "utf8"); } catch { return ""; } };
const FILE = "flags/failed-bookings.jsonl";
const APART = 5 * 60 * 1000;

const now = Date.now() + (Number(read("scripts/clock")) || 0);
const last = read(FILE).trim().split("\n").at(-1);
let next = last ? JSON.parse(last).time : new Date(Date.now() - 60 * 60 * 1000).toISOString();
const lines = [];
for (let time = Date.parse(next) + APART; time <= now; time += APART) {
  next = new Date(time).toISOString();
  lines.push(JSON.stringify({ time: next, value: [0.01, 0.02, 0.01, 0.03][(time / APART) % 4 | 0], count: 40 }) + "\n");
}
if (lines.length > 0) appendFileSync(at(FILE), lines.join(""));
await import("./main.mjs");
