// Guards rights, data: a check that was cut off is no pass, and a killed one leaves nothing that runs
// node --test scripts/lane.test.mjs
// What lane.mjs and light do with short jobs, in a home of their own, so never in the lane or the places that others use.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test as aTest } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { split } from "./lane.mjs";

// Everywhere else nothing starts the lane.
const test = (name, ...rest) => aTest(name, { skip: process.platform !== "linux" && "Only Linux has the lane", ...(rest.length > 1 && process.platform === "linux" && rest[0]) }, rest.at(-1));
const LANE = fileURLToPath(new URL("lane.mjs", import.meta.url)), LIGHT = fileURLToPath(new URL("light", import.meta.url));
let home, started;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "lane-"));
  mkdirSync(join(home, ".cache/orchard"), { recursive: true });
  started = [];
});
afterEach(async () => {
  for (const one of started) one.child.kill("SIGTERM");
  await Promise.all(started.map(one => one.ends));
  rmSync(home, { recursive: true, force: true });
});

const COMMIT = Object.fromEntries(["a", "b", "c"].map(one => [one, one.repeat(40)]));
function start(command, args, env = {}) {
  const child = spawn(command, args, { env: { ...process.env, HOME: home, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const one = { child, said: "" };
  for (const from of [child.stdout, child.stderr]) from.on("data", part => one.said += part);
  // Not "close": what is left behind would hold it open, which is a fault to find here.
  one.ends = new Promise(done => child.on("exit", (code, signal) => pause(50).then(() => done(code ?? signal))));
  started.push(one);
  return one;
}
const lane = (branch, commit, script, env) => start(process.execPath, [LANE, "--branch", branch, "--commit", COMMIT[commit], "--", "bash", "-c", script], env);
const file = (name) => join(home, name);
const says = (name) => existsSync(file(name)) ? readFileSync(file(name), "utf8").trim() : "";
async function until(what, why) {
  for (const end = performance.now() + 20_000; !what(); await pause(20)) assert(performance.now() < end, `It never came: ${why}`);
}
const there = (name) => until(() => says(name), name);
/** It can end at any moment, also between two looks. So this takes only one. */
function lives(pid) {
  try {
    return !/^State:\tZ/m.test(readFileSync(`/proc/${pid}/status`, "utf8"));
  } catch (error) {
    if (["ENOENT", "ESRCH"].includes(error.code)) return false;
    throw error;
  }
}
const lastLine = (one) => one.said.trim().split("\n").at(-1);

test("one command says once how it ended, in words and by its code", async () => {
  for (const [script, code, words] of [
    ["exit 0", 0, /^Lane: x at aaaaaaa: passed, /],
    ["exit 3", 3, /: FAILED with 3, /],
    // Its own codes would say something else.
    ["exit 75", 1, /: FAILED with 75, /],
    ["exit 76", 1, /: FAILED with 76, /],
    ["kill -KILL $$", 76, /: cut by SIGKILL, /],
    ["bash -c 'kill -KILL $$'; exit $?", 76, /: cut by signal 9, /],
  ]) {
    const one = lane("x", "a", script);
    assert.equal(await one.ends, code, one.said);
    assert.match(lastLine(one), words);
  }
});

test("without a systemd that runs for somebody nothing runs, and that is no result", async () => {
  const one = lane("x", "a", "echo ran > $HOME/ran", { XDG_RUNTIME_DIR: home, DBUS_SESSION_BUS_ADDRESS: `unix:path=${home}/none` });
  assert.equal(await one.ends, 76, one.said);
  assert.match(lastLine(one), /could not start/);
  assert.equal(says("ran"), "");
});

test("a check has its processors, says which are for the pages, and weighs more than others", async () => {
  const one = lane("x", "a", 'taskset -cp $$ | sed "s/.* //"; echo "$ORCHARD_PAGES_ON $ORCHARD_OTHERS_ON"; cat /sys/fs/cgroup$(cut -d: -f3 /proc/self/cgroup)/cpu.weight; echo "in the lane: $ORCHARD_IN_LANE"');
  assert.equal(await one.ends, 0, one.said);
  // taskset writes two of them with a comma.
  const parts = split(), all = cpus().length === 2 ? "0,1" : `0-${cpus().length - 1}`;
  assert.deepEqual(one.said.split("\n").slice(1, 5), [parts?.lane ?? all, `${parts?.pages ?? ""} ${parts?.others ?? ""}`, "10000", "in the lane: 1"]);
  assert.deepEqual([split(8), split(16)], [undefined, { pages: "0-5", others: "6-13", lane: "0-13", free: "14,15" }]);
});

test("a check gets nothing that a job of GitHub adds", async () => {
  const one = lane("x", "a", 'echo "<$GH_TOKEN$GITHUB_TOKEN$ACTIONS_RUNTIME_TOKEN$RUNNER_TEMP$CI$ORCHARD_OWN>"', { GH_TOKEN: "a", GITHUB_TOKEN: "b", ACTIONS_RUNTIME_TOKEN: "c", RUNNER_TEMP: "d", CI: "true", ORCHARD_OWN: "own" });
  assert.equal(await one.ends, 0, one.said);
  assert.match(one.said, /^<own>$/m);
});

test("checks of different branches run one after the other, in their order", async () => {
  const all = [lane("one", "a", "echo ran > $HOME/one; until [ -e $HOME/go ]; do sleep 0.05; done")];
  await there("one");
  for (const name of ["two", "three", "four"]) {
    all.push(lane(name, "a", `echo ${name} begins >> $HOME/line; sleep 0.2; echo ${name} ends >> $HOME/line`));
    // Each has to stand in line before the next one comes.
    await until(() => / waits, /.test(all.at(-1).said), name);
  }
  assert.equal(says("line"), "");
  writeFileSync(file("go"), "");
  assert.deepEqual(await Promise.all(all.map(one => one.ends)), [0, 0, 0, 0]);
  assert.deepEqual(says("line").split("\n"), ["two", "three", "four"].flatMap(name => [`${name} begins`, `${name} ends`]));
});

test("a newer check of a branch replaces the older one, with all that it started, and no other branch", async () => {
  const other = lane("other", "a", "echo $$ > $HOME/other; until [ -e $HOME/go ]; do sleep 0.05; done");
  await there("other");
  const waiting = lane("x", "a", "echo ran > $HOME/waiting");
  await until(() => / waits, /.test(waiting.said), "it waits");
  const running = lane("x", "b", "setsid sleep 60 & echo $! > $HOME/left; trap 'exit 0' TERM; echo ran > $HOME/running; while :; do sleep 0.1; done");
  assert.equal(await waiting.ends, 75);
  assert(lives(other.child.pid), "it does not wait for the one before it");
  assert.match(lastLine(waiting), new RegExp(`x at aaaaaaa: replaced by ${COMMIT.b}`));
  writeFileSync(file("go"), "");
  assert.equal(await other.ends, 0, other.said);
  await there("running");
  const newest = lane("x", "c", "cat $HOME/left | xargs -I% test ! -e /proc/%");
  // It ended well when it was asked to stop, and that is no pass.
  assert.equal(await running.ends, 75, running.said);
  assert.match(lastLine(running), new RegExp(`replaced by ${COMMIT.c}`));
  assert.equal(await newest.ends, 0, newest.said);
  assert.equal(says("waiting"), "");
  assert(!lives(says("left")));
});

test("what a check leaves behind is named and stopped, and holds nobody up", async () => {
  const one = lane("x", "a", "setsid sleep 61 & echo $! > $HOME/left; exit 0");
  assert.equal(await one.ends, 0, one.said);
  assert.match(one.said, new RegExp(`still there at the end.*\\n {2}${says("left")} sleep 61\\n`));
  assert(!lives(says("left")));
});

test("a check that is killed leaves nothing that runs and no lock", async () => {
  const one = lane("x", "a", "setsid sleep 62 & echo $! > $HOME/left; echo $$ > $HOME/own; wait");
  await there("own");
  one.child.kill("SIGKILL");
  await until(() => !lives(says("left")) && !lives(says("own")), "both are gone");
  const next = lane("y", "b", "true");
  assert.equal(await next.ends, 0, next.said);
});

test("one that is killed while it waits leaves nobody in the line", async () => {
  const first = lane("x", "a", "echo ran > $HOME/ran; until [ -e $HOME/go ]; do sleep 0.05; done");
  await there("ran");
  const waiting = lane("y", "a", "true");
  await until(() => / waits, /.test(waiting.said), "it waits");
  const [lock] = readFileSync(`/proc/${waiting.child.pid}/task/${waiting.child.pid}/children`, "utf8").trim().split(" ");
  assert.match(readFileSync(`/proc/${lock}/cmdline`, "utf8"), /^flock\0/);
  waiting.child.kill("SIGKILL");
  await until(() => !lives(lock), "the end of its lock");
  assert(lives(first.child.pid));
});

test("a check ends with whoever holds its input, if it was told to", async () => {
  const child = spawn(process.execPath, [LANE, "--with-input", "--branch", "x", "--commit", COMMIT.a, "--", "bash", "-c", "echo $$ > $HOME/own; sleep 64"], { env: { ...process.env, HOME: home }, stdio: ["pipe", "ignore", "inherit"] });
  const ends = new Promise(done => child.on("exit", done));
  await there("own");
  child.stdin.destroy();
  assert.equal(await ends, 76);
  assert(!lives(says("own")));
});

test("a check that somebody stops has no result", async () => {
  const one = lane("x", "a", "trap 'exit 0' TERM; echo ran > $HOME/ran; while :; do sleep 0.1; done");
  await there("ran");
  one.child.kill("SIGTERM");
  assert.equal(await one.ends, 76, one.said);
  assert.match(lastLine(one), /stopped by SIGTERM/);
});

test("the lane ends only what is in a scope of its own", async () => {
  const stranger = start("bash", ["-c", "exec sleep 63"]);
  // What a computer that started again finds: the name of a scope that is gone.
  mkdirSync(file(".cache/orchard/lane"), { recursive: true });
  writeFileSync(file(".cache/orchard/lane/last-group"), "/sys/fs/cgroup/user.slice/orchard-lane-1-1.scope");
  const one = lane("x", "a", "true");
  assert.equal(await one.ends, 0, one.said);
  assert(lives(stranger.child.pid));
});

const ROOMY = { LIGHT_MOST_USED: "100000", LIGHT_LEAST_FREE: "0", LIGHT_LEAST_MEMORY: "0", LIGHT_MUCH_MEMORY: "0" };
/** A small job that says it runs, and ends once it is let go. */
const HOLD = 'echo ran > $HOME/$0; until [ -e $HOME/go-$0 ]; do sleep 0.05; done';
const light = (name, env) => start(LIGHT, ["bash", "-c", HOLD, name], { ...ROOMY, ...env });
/** What copies of light did that had two places. They stay in other worktrees for a while. */
const oldLight = (name) => start("bash", ["-c", `cd $HOME/.cache/orchard; exec 8> light-gate.lock; flock 8
  until for n in 1 2; do exec 9> light-$n.lock; flock -n 9 && break; done; do exec 9>&-; sleep 0.1 8>&-; done
  exec 8>&-; (${HOLD}) 9>&- & trap "kill $!" TERM; wait`, name]);
const letGo = (...names) => names.forEach(name => writeFileSync(file(`go-${name}`), ""));
const waits = async (name) => {
  await pause(700);
  assert.equal(says(name), "", `${name} has to wait`);
};
/** How the program that it started is called, and in what the kernel lets that wait. /proc/locks hides a lock whose first owner is gone. */
function child(one) {
  try {
    const [pid] = readFileSync(`/proc/${one.child.pid}/task/${one.child.pid}/children`, "utf8").split(" ");
    return ["comm", "wchan"].map(what => readFileSync(`/proc/${pid}/${what}`, "utf8").trim()).join(" ");
  } catch {
    return "";
  }
}
/** What light reads to know that a check runs. */
function laneRuns() {
  mkdirSync(file(".cache/orchard/lane"), { recursive: true });
  writeFileSync(file(".cache/orchard/lane/last-group"), `${home}\n\n`);
}

const SIX = ["one", "two", "three", "four", "five", "six"];
test("light --no-wait takes a place or leaves without running, even at a busy gate", async () => {
  const little = { ...ROOMY, LIGHT_LEAST_MEMORY: "100000" };
  const now = (env, ...args) => spawnSync(LIGHT, ["--no-wait", ...args], { env: { ...process.env, HOME: home, ...env }, encoding: "utf8", timeout: 5000 });
  const busy = (env) => {
    const result = now(env, "touch", file("unexpected"));
    assert.equal(result.status, 75, result.stderr);
    assert.match(result.stderr, /busy.*nothing ran/);
    assert(!existsSync(file("unexpected")));
  };
  const first = light("first", little);
  await there("first");
  busy(little);
  const next = light("next", little);
  await until(() => /^sleep /.test(child(next)), "the next one holds the gate");
  // There would be room if it went around the one who came first.
  busy(ROOMY);
  letGo("first");
  await there("next");
  letGo("next");
  assert.deepEqual(await Promise.all([first.ends, next.ends]), [0, 0]);
  assert.equal(now(little, LIGHT, "--no-wait", "true").status, 0);
  assert.equal(now(little, "bash", "-c", "exit 17").status, 17);
  assert.equal(now(little, "bash", "-c", "exit 75").status, 1);
  assert.equal(spawnSync(LIGHT, ["bash", "-c", "exit 75"], { env: { ...process.env, HOME: home, ...little } }).status, 75);
  assert.equal(now(little).status, 2);
  for (const lock of ["light-6.lock", "light-gate.lock"]) {
    const path = file(`.cache/orchard/${lock}`);
    rmSync(path);
    mkdirSync(path);
    assert.equal(now(little, "touch", file("unexpected")).status, 1);
    assert(!existsSync(file("unexpected")));
    rmSync(path, { recursive: true });
  }
});

test("light has six places, the seventh waits, and one inside another takes none", async () => {
  const six = SIX.map(name => start(LIGHT, ["bash", "-c", `${HOLD}; ${LIGHT} true`, name], ROOMY));
  await Promise.all(SIX.map(there));
  const seventh = start(LIGHT, ["bash", "-c", "echo $CARGO_BUILD_JOBS > $HOME/seven"], ROOMY);
  await waits("seven");
  // The highest place. The others are still taken while it asks for one more.
  letGo("one");
  await there("seven");
  letGo(...SIX);
  assert.deepEqual(await Promise.all([...six, seventh].map(one => one.ends)), [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(says("seven"), "4");
});

test("light has three places while a check runs, and counts who began before it", async () => {
  SIX.forEach(name => light(name));
  await Promise.all(SIX.map(there));
  laneRuns();
  light("seven");
  letGo("one", "two", "three");
  await waits("seven");
  letGo("four");
  await there("seven");
  light("eight");
  await waits("eight");
  letGo("five", "six", "seven");
  await there("eight");
  letGo("eight");
});

test("light has three places while memory is short", async () => {
  const short = { LIGHT_MUCH_MEMORY: "100000" };
  ["one", "two", "three"].forEach(name => light(name, short));
  await Promise.all(["one", "two", "three"].map(there));
  light("four", short);
  await waits("four");
  letGo("one");
  await there("four");
  letGo("two", "three", "four");
});

test("with too little memory light runs one after the other, in their order", async () => {
  const little = { LIGHT_LEAST_MEMORY: "100000" }, names = ["one", "two", "three", "four"];
  light("one", little);
  await there("one");
  for (const name of names.slice(1)) {
    const next = light(name, little);
    // Each has to stand in line before the next one comes. What it says comes a moment before that.
    // The first in the line looks for a place every now and then, the others sleep until they have the lock.
    await until(() => (name === "two" ? /^sleep / : /^flock .*lock_inode/).test(child(next)), name);
  }
  for (const [at, name] of names.entries()) {
    await there(name);
    if (names[at + 1]) await waits(names[at + 1]);
    letGo(name);
  }
});

test("light leaves their two places to older copies of it, and together they are no more than allowed", async () => {
  const four = SIX.slice(0, 4);
  four.forEach(name => light(name));
  await Promise.all(four.map(there));
  ["old-one", "old-two"].forEach(oldLight);
  await Promise.all(["old-one", "old-two"].map(there));
  light("five");
  await waits("five");
  letGo("old-one");
  await there("five");
  letGo(...four, "five", "old-two");
  await Promise.all(started.map(one => one.ends));
  // With three places, the third is the only one that an older copy cannot see.
  laneRuns();
  ["six", "seven"].forEach(name => light(name));
  await Promise.all(["six", "seven"].map(there));
  oldLight("old-three");
  await there("old-three");
  oldLight("old-four");
  await waits("old-four");
  letGo("six", "seven");
  await there("old-four");
  letGo("old-three", "old-four");
});

test("light keeps to the processors that the lane leaves free, and only while a check runs", { skip: !split() && "Too few processors" }, async () => {
  // From others than the free ones, because whoever runs these tests can be there already.
  const where = async () => {
    const one = start("taskset", ["-c", "0,1", LIGHT, "bash", "-c", "taskset -cp $$"], ROOMY);
    assert.equal(await one.ends, 0, one.said);
    return one.said.trim().split(" ").at(-1);
  };
  assert.equal(await where(), "0,1");
  const one = lane("x", "a", "echo ran > $HOME/ran; until [ -e $HOME/go ]; do sleep 0.05; done");
  await there("ran");
  assert.equal(await where(), split().free);
  one.child.kill("SIGKILL");
  await one.ends;
  // Nobody was left to clear away what says that a check runs.
  await until(() => !existsSync(says(".cache/orchard/lane/last-group").split("\n")[0]), "the end of the scope");
  assert.equal(await where(), "0,1");
});

test("light does nothing if the disk is too full", () => {
  const env = { LIGHT_MOST_USED: "100000" };
  assert.equal(spawnSync(LIGHT, ["true"], { env: { ...process.env, HOME: home, ...env, LIGHT_LEAST_FREE: "1000000" } }).status, 73);
  assert.equal(spawnSync(LIGHT, ["--no-wait", "true"], { env: { ...process.env, HOME: home, ...env, LIGHT_LEAST_FREE: "1000000" } }).status, 73);
});
