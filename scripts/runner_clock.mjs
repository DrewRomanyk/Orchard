// Gives a plugin the clock of a test, see runner_clock.py. Loaded before the plugin with --import.
//
// Its file has a byte for each millisecond that passed, so several programs can move it on at once. A pause of the plugin
// takes as long as ever, and moves it on if it is long enough to count. A limit only waits for it, and has a file in `due`
// until it counted. While the file `stands` is there, no pause moves it beyond the time in that file.
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { Socket } from "node:net";
import { join } from "node:path";
import pauses from "node:timers/promises";

const { PLAYED_CLOCK: folder, PLAYED_FROM: from, PLAYED_PAUSES: shortest, PLAYED_LEAST: least } = process.env;
const file = join(folder, "now"), stands = join(folder, "stands"), passed = () => statSync(file).size, began = passed();
Date.now = () => Number(from) + passed();
performance.now = () => passed() - began;

// As Node takes them: what is no time or too long is over at once.
const inNode = (time) => (time >= 1 && time <= 2 ** 31 - 1 ? Math.ceil(time) : 1);
const pause = pauses.setTimeout;
pauses.setTimeout = async (time, ...more) => {
  const said = await pause(time, ...more);
  if (inNode(time) >= Number(shortest)) await goesOn(Math.max(inNode(time), Number(least)));
  return said;
};
/** The time in the file, or none. The test can take it away at any moment. */
function standsAt() {
  try {
    return Number(readFileSync(stands));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return Infinity;
  }
}
async function goesOn(time) {
  const first = Math.min(time, Math.max(0, standsAt() - passed()));
  appendFileSync(file, Buffer.alloc(first));
  if (first === time) return;
  while (existsSync(stands)) await pause(2);
  appendFileSync(file, Buffer.alloc(time - first));
}
syncBuiltinESMExports();

// On a busy computer the other end can hear of an end only a moment later, so it is told to wait for that.
let ended = 0;
const { destroy } = Socket.prototype;
Socket.prototype.destroy = function (...why) {
  if (!this.destroyed && this.remotePort) ended += 1;
  return destroy.apply(this, why);
};

let count = 0;
// The file of each limit that is still to come, and of each that counts now, with how many connections had ended before.
const limits = new Map(), counting = new Map();
function limit(act, time) {
  const at = passed() + time, due = join(folder, "due", `${at}-${process.pid}-${++count}`);
  writeFileSync(due, "");
  const timer = setInterval(() => {
    if (passed() < at) return;
    clearInterval(timer);
    // From here on it is no matter of the plugin, which often clears a timer that is over.
    limits.delete(timer);
    counting.set(due, ended);
    act();
    // Whoever moves the clock goes on after that. By then the plugin has ended the connection, if it does so because of this.
    let turns = 20;
    const turn = () => (hasCounted(due, !--turns) ? undefined : setImmediate(turn));
    turn();
  }, 2);
  limits.set(timer, due);
  return timer;
}
/** Says so once a connection ended because of it, or if this is the last look. */
function hasCounted(due, isLast) {
  const isBecause = ended > counting.get(due);
  if (isBecause) renameSync(due, `${due}-ended`);
  else if (isLast) rmSync(due, { force: true });
  else return false;
  return counting.delete(due);
}
function over(timer) {
  if (!limits.has(timer)) return;
  rmSync(limits.get(timer), { force: true });
  limits.delete(timer);
}
const { setTimeout: usual, clearTimeout: clear } = globalThis;
// Node's fetch looks after its connections with this too, which is no limit of the plugin.
const isOfNode = () => new Error().stack.includes("node:internal/deps/");
globalThis.setTimeout = (act, time, ...more) => (
  isOfNode() ? usual(act, time, ...more) : limit(() => act(...more), inNode(time)));
globalThis.clearTimeout = (timer) => {
  clear(timer);
  over(timer);
};
const { timeout } = AbortSignal;
AbortSignal.timeout = (time) => {
  // Refuses the times that Node refuses.
  timeout.call(AbortSignal, time);
  const late = new AbortController();
  limit(() => late.abort(new DOMException("It took too long.", "TimeoutError")), time).unref();
  return late.signal;
};

process.on("exit", () => {
  for (const timer of limits.keys()) over(timer);
  for (const due of counting.keys()) hasCounted(due, true);
  // What it worked itself, which a busy computer makes little longer.
  const { user, system } = process.cpuUsage();
  appendFileSync(join(folder, "worked"), `${(user + system) / 1e6}\n`);
});
