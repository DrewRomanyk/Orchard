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
import { endGroup } from "./group.mjs";

const LONGEST_OUTPUT = 8000;
// Orchard refuses a run that writes over 4 MiB. In the 1800 seconds of extension.json this stays
// below 3 MB, however much the checks print.
const TOLD_PER_SECOND = 1500;
const GUARD = fileURLToPath(new URL("./guard.mjs", import.meta.url));

const say = (line) => {
  const text = JSON.stringify(line) + "\n";
  process.stdout.write(text);
  return Buffer.byteLength(text);
};
const report = (about, value, output) => say({ about, kind: "check_changed", value, output });
// Cutting the text may have split a character.
const plain = (output) => stripVTControlCharacters(output).toWellFormed();

// Tells what a running check printed so far. If the run is stopped, nobody hears its end any
// more, and this is all that is left to find out where it hung.
let tellAgain = 0;
function teller(name) {
  let output = "";
  let timer;
  const tell = () => {
    timer = undefined;
    const size = report(name, "running", plain(output));
    tellAgain = performance.now() + Math.max(1000, (size / TOLD_PER_SECOND) * 1000);
  };
  return {
    printed(text) {
      output = text;
      timer ??= setTimeout(tell, Math.max(0, tellAgain - performance.now()));
    },
    end: () => clearTimeout(timer),
  };
}

function commandOf({ name, input }) {
  const command = input?.command;
  const isWord = (part) => typeof part === "string" && part !== "";
  if (!Array.isArray(command) || command.length === 0 || !command.every(isWord)) {
    throw new Error(`${name}: command must be a list of words, starting with the program`);
  }
  return command;
}

// Standard output belongs to the reports, so a check never gets it.
async function run(command, printed) {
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
    stream.on("data", (text) => {
      output = (output + text).slice(-LONGEST_OUTPUT);
      printed(output);
    });
  }
  const closed = once(guard, "close");
  // No message means that the check ended its guard too.
  const [ending] = await Promise.race([once(guard, "message"), once(guard, "exit").then(() => [{}])]);
  await endGroup(guard.pid, onlyEnded);
  const inTime = await Promise.race([closed.then(() => true), sleep(1000, false, { ref: false })]);
  if (!inTime) throw new Error("The check left a process running that run-checks cannot stop");
  // As in a shell. The worker may be who removed the program, so they have to hear it.
  if (ending.message) return { value: "fail", output: ending.message };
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

const { revision, items } = JSON.parse(readFileSync(0, "utf8"));
const checks = items.map((item) => ({ name: item.name, command: commandOf(item) }));
const requireSameFiles = rememberCommit(revision);
for (const { name, command } of checks) {
  report(name, "running");
  const { printed, end } = teller(name);
  const { value, output } = await run(command, printed);
  end();
  // A check may leave new files behind, such as a report. It may not edit what was saved.
  requireSameFiles(`After ${name}`);
  report(name, value, plain(output));
}
say({ done: true });
