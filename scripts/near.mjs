// The quickest answer after a change: its types, and the tests that stand nearest to it.
//
//   node scripts/near.mjs            what nobody committed yet, or else what differs from origin/next
//   node scripts/near.mjs --watch    the same again after each save, only for what was saved
//
// It leaves out most of what a change can break. `check.mjs --changed` belongs before the handoff.
import { execFileSync, spawn } from "node:child_process";
import { watch } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { brief } from "./first-wrong.mjs";
import { nearest, touched } from "./nearest.mjs";
import { changedFiles } from "./what-to-check.mjs";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const { values: flags } = parseArgs({ options: { watch: { type: "boolean" } } });
const ask = (command, ...args) => execFileSync(command, args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
const seconds = from => ((performance.now() - from) / 1000).toFixed(1) + " s";

let running = [];
function stop() {
  for (const { pid } of running) {
    try {
      process.kill(-pid, "SIGTERM");
    } catch (error) {
      if (error.code !== "ESRCH" && error.code !== "EPERM") throw error;
    }
  }
}
for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, () => { stop(); process.exit(1); });

function run([command, ...args]) {
  const from = performance.now(), said = [];
  // In a group of its own, so that the next save also ends what it started.
  const child = spawn(command, args, { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { CARGO_BUILD_JOBS: "4", ...process.env } });
  running.push(child);
  for (const out of [child.stdout, child.stderr]) out.on("data", part => said.push(part));
  return new Promise((done) => {
    child.on("error", error => done(error.message));
    child.on("close", (code, signal) => done(code ?? signal));
  }).then((ended) => {
    running = running.filter(one => one !== child);
    return { ended, took: seconds(from), said: Buffer.concat(said).toString() };
  });
}

/** Whether all of it passed, or `undefined` if a newer save made it pointless. */
async function round(files, since, isOld = () => false) {
  // Asked each time, because a save can add a program.
  const { packages } = JSON.parse(ask("cargo", "metadata", "--format-version=1", "--locked", "--no-deps"));
  const { steps, nothing } = nearest(cwd, packages, files, file => touched(cwd, since, file));
  const from = performance.now();
  // Those of cargo wait for each other anyway, and types are what is wrong most often.
  const lines = Map.groupBy(steps, ({ command }) => command[0] === "cargo" ? "cargo" : command);
  const passed = await Promise.all([...lines.values()].map(async (line) => {
    for (const { name, command } of line) {
      const { ended, took, said } = await run(command);
      if (isOld()) return undefined;
      // Cargo is content with a name that no test has.
      const ran = [...said.matchAll(/^test result: ok\. (\d+) passed/gm)].reduce((all, [, number]) => all + Number(number), 0);
      const count = ran > 0 ? `, ${ran} tests` : /^test result: /m.test(said) ? ", but it has no test" : "";
      console.log(`${ended === 0 ? "pass" : "FAIL"} ${took.padStart(7)}  ${name}${count}`);
      if (ended === 0) continue;
      const { line, text, isCut } = brief(said, 60);
      console.log(`\n${line}\n\n${text}\n${isCut ? "\nThis is a part. All of it: " : "\nAgain: "}mise exec -- ${command.join(" ")}\n`);
      return false;
    }
    return true;
  }));
  if (isOld()) return undefined;
  if (nothing.length > 0) console.log(`Nothing here is near enough to ${nothing.join(", ")}.`);
  console.log(`${passed.every(Boolean) ? "Nothing near it is broken" : "BROKEN"}, after ${seconds(from)}. Before the handoff: mise exec -- node scripts/check.mjs --changed`);
  return passed.every(Boolean);
}

const uncommitted = () => changedFiles(cwd, "HEAD");
if (flags.watch) {
  let saved = new Set(), number = 0, timer;
  const begin = async () => {
    const own = ++number;
    stop();
    // What git ignores is no change, such as the build folders.
    const all = new Set(uncommitted());
    const files = [...saved].filter(file => all.has(file));
    if (files.length === 0) return;
    console.log(`\n${new Date().toLocaleTimeString("en-GB")}  ${files.join(", ")}`);
    // Until it is right, it is looked at again with whatever comes next.
    if (await round(files, "HEAD", () => own !== number)) saved = new Set([...saved].filter(file => !files.includes(file)));
  };
  watch(cwd, { recursive: true }, (_, file) => {
    if (!file || /^(target|\.git)(\/|$)|(^|\/)(node_modules|dist|\.generated)\//.test(file)) return;
    // Some editors save a file under another name first.
    if (basename(file).endsWith("~")) return;
    saved.add(file);
    clearTimeout(timer);
    timer = setTimeout(begin, 150);
  });
  console.log("Waits for a save.");
} else {
  const since = uncommitted().length > 0 ? "HEAD" : ask("git", "merge-base", "origin/next", "HEAD").trim();
  process.exitCode = await round(changedFiles(cwd, since), since) ? 0 : 1;
}
