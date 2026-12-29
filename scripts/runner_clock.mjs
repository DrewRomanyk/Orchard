// Gives a plugin the clock of a test, see runner_clock.py. Loaded before the plugin with --import.
//
// Its file has a byte for each millisecond that passed, so several programs can move it on at once. A pause of the plugin
// takes as long as ever, and moves it on if they count. A limit only waits for it, and has a file in `due` until it counted.
import { appendFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { Socket } from "node:net";
import { join } from "node:path";
import pauses from "node:timers/promises";

const { PLAYED_CLOCK: folder, PLAYED_FROM: from, PLAYED_PAUSES: counts } = process.env;
const file = join(folder, "now"), passed = () => statSync(file).size, began = passed();
Date.now = () => Number(from) + passed();
performance.now = () => passed() - began;

const pause = pauses.setTimeout;
pauses.setTimeout = async (time, ...more) => {
  const said = await pause(time, ...more);
  if (counts) appendFileSync(file, Buffer.alloc(Math.ceil(time)));
  return said;
};
syncBuiltinESMExports();

// On a busy computer the other end can hear of an end only a moment later, so it is told to wait for that.
let ended = 0;
const { destroy } = Socket.prototype;
Socket.prototype.destroy = function (...why) {
  if (!this.destroyed && this.remotePort) ended += 1;
  return destroy.apply(this, why);
};

let count = 0;
const limits = new Map();
function limit(act, time) {
  const at = passed() + Math.ceil(time), due = join(folder, "due", `${at}-${process.pid}-${++count}`);
  writeFileSync(due, "");
  const timer = setInterval(() => {
    if (passed() < at) return;
    clearInterval(timer);
    const before = ended;
    act();
    // Whoever moves the clock goes on after that. By then the plugin has ended the connection, if it does so because of this.
    let turns = 20;
    const turn = () => {
      if (--turns) return setImmediate(turn);
      if (ended > before && limits.has(timer)) renameSync(due, `${due}-ended`);
      over(timer);
    };
    turn();
  }, 2);
  limits.set(timer, due);
  return timer;
}
function over(timer) {
  rmSync(limits.get(timer), { force: true });
  limits.delete(timer);
}
const { setTimeout: usual, clearTimeout: clear } = globalThis;
// Node's fetch looks after its connections with this too, which is no limit of the plugin.
const isOfNode = () => new Error().stack.includes("node:internal/deps/");
globalThis.setTimeout = (...asked) => (isOfNode() ? usual(...asked) : limit(...asked));
globalThis.clearTimeout = (timer) => {
  clear(timer);
  if (limits.has(timer)) over(timer);
};
AbortSignal.timeout = (time) => {
  const late = new AbortController();
  limit(() => late.abort(new DOMException("It took too long.", "TimeoutError")), time).unref();
  return late.signal;
};

process.on("exit", () => {
  for (const timer of limits.keys()) over(timer);
  // What it worked itself, which a busy computer makes little longer.
  const { user, system } = process.cpuUsage();
  appendFileSync(join(folder, "worked"), `${(user + system) / 1e6}\n`);
});
