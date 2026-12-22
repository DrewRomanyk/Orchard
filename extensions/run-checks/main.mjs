// Each item is one check: { name, input: { command: [program, ...arguments] } }.
// The working directory must be a clean checkout of the requested revision, and no check may
// change a file of that commit. Otherwise a result would describe files that are not in it.
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";

const LONGEST_OUTPUT = 8000;

const { revision, items } = JSON.parse(readFileSync(0, "utf8"));
const say = (line) => process.stdout.write(JSON.stringify(line) + "\n");
const report = (about, value, output) => say({ about, kind: "check_changed", value, output });

// The repository's own settings must not start a program here.
const git = (...args) => execFileSync(
  "git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args], { encoding: "utf8" },
).trim();

function requireCommit(when, untracked) {
  const head = git("rev-parse", "HEAD");
  if (head !== revision) throw new Error(`${when}: this is ${head}, not ${revision}`);
  const changed = git("status", "--porcelain", `--untracked-files=${untracked}`);
  if (changed) throw new Error(`${when}: these files differ from ${revision}\n${changed}`);
}

// Standard output belongs to the reports, so a check never gets it.
function run([program, ...args]) {
  return new Promise((resolve) => {
    let output = "";
    const child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"] });
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", (text) => { output = (output + text).slice(-LONGEST_OUTPUT); });
    }
    child.on("error", (error) => resolve({ value: "cancelled", output: error.message }));
    child.on("exit", (code) => {
      // Something the check left running can hold its output open. Do not wait for it.
      const giveUp = setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); }, 1000);
      child.on("close", () => {
        clearTimeout(giveUp);
        resolve({ value: code === 0 ? "pass" : "fail", output });
      });
    });
  });
}

requireCommit("Before the checks", "all");
for (const { name, input } of items) {
  report(name, "running");
  const { value, output } = await run(input.command);
  // A check may leave new files behind, such as a report. It may not edit what was saved.
  requireCommit(`After ${name}`, "no");
  // Cutting the text may have split a character.
  report(name, value, stripVTControlCharacters(output).toWellFormed());
}
say({ done: true });
