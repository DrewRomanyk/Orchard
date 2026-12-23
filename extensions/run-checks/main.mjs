// Each item is one check: { name, input: { command: [program, ...arguments] } }.
// The working directory must be the top of a clean checkout of the requested revision, and no
// check may change a file of that commit. Otherwise a result would describe other files.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, readdirSync, readlinkSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { rememberCommit } from "./commit.mjs";

const LONGEST_OUTPUT = 8000;
const GUARD = fileURLToPath(new URL("./guard.mjs", import.meta.url));

const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
const report = (about, value, output) => say({ about, kind: "check_changed", value, output });

function commandOf({ name, input }) {
  const command = input?.command;
  const isWord = (part) => typeof part === "string" && part !== "";
  if (!Array.isArray(command) || command.length === 0 || !command.every(isWord)) {
    throw new Error(`${name}: command must be a list of words, starting with the program`);
  }
  return command;
}

// Standard output belongs to the reports, so a check never gets it.
async function run(command) {
  // The guard keeps our standard error open. Whoever stops us and waits for it to close knows
  // that the guard has ended the check as well.
  const guard = spawn(process.execPath, [GUARD, ...command], {
    detached: true,
    stdio: ["ignore", "pipe", "inherit", "ipc", "pipe"],
  });
  let output = "";
  const streams = [guard.stdout, guard.stdio[4]];
  for (const stream of streams) {
    stream.setEncoding("utf8");
    stream.on("data", (text) => { output = (output + text).slice(-LONGEST_OUTPUT); });
  }
  const closed = once(guard, "close");
  // No message means that the check ended its guard too.
  const [ending] = await Promise.race([once(guard, "message"), once(guard, "exit").then(() => [{}])]);
  await endGroup(guard.pid);
  const inTime = await Promise.race([closed.then(() => true), sleep(1000, false, { ref: false })]);
  if (!inTime) throw new Error("The check left a process running that run-checks cannot stop");
  if (ending.message) return { value: "cancelled", output: ending.message };
  return { value: ending.code === 0 ? "pass" : "fail", output };
}

// Linux finds a group as long as an ended process of it was not collected. In a container the
// first program may never collect any, so look whether anything still runs.
function onlyEnded(id) {
  if (process.platform !== "linux") return false;
  // In a sandbox this can be the list of the container around it, which counts from elsewhere.
  if (readlinkSync("/proc/self") !== String(process.pid)) return false;
  return !readdirSync("/proc").some((pid) => {
    if (!/^\d+$/.test(pid)) return false;
    let stat;
    try {
      stat = readFileSync(`/proc/${pid}/stat`, "latin1");
    } catch (error) {
      // Gone meanwhile, or hidden because it belongs to someone else.
      if (["ENOENT", "ESRCH", "EACCES", "EPERM"].includes(error.code)) return false;
      throw error;
    }
    // The name before the last bracket can hold anything.
    const facts = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const [state, , group] = facts;
    const threads = Number(facts[17]);
    return Number(group) === id && state !== "X" && !(state === "Z" && threads <= 1);
  });
}

async function endGroup(id) {
  for (let tries = 0; tries < 500; tries += 1) {
    try {
      process.kill(-id, "SIGKILL");
      if (onlyEnded(id)) return;
    } catch (error) {
      if (error.code === "ESRCH") return;
      // On macOS this means that only ended processes are left, waiting to be collected.
      if (error.code !== "EPERM") throw error;
    }
    await sleep(10);
  }
  throw new Error("The check's processes did not end");
}

const { revision, items } = JSON.parse(readFileSync(0, "utf8"));
const checks = items.map((item) => ({ name: item.name, command: commandOf(item) }));
const requireSameFiles = rememberCommit(revision);
for (const { name, command } of checks) {
  report(name, "running");
  const { value, output } = await run(command);
  // A check may leave new files behind, such as a report. It may not edit what was saved.
  requireSameFiles(`After ${name}`);
  // Cutting the text may have split a character.
  report(name, value, stripVTControlCharacters(output).toWellFormed());
}
say({ done: true });
