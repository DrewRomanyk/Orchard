// The quickest answer after a change: its types, and the tests that stand nearest to it.
//
//   node scripts/near.mjs    what nobody committed yet, or else what differs from origin/main
//
// It leaves out most of what a change can break. `check.mjs --changed` belongs before the handoff.
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { brief } from "./first-wrong.mjs";
import { nearest, touched } from "./nearest.mjs";
import { ORIGINS } from "./trunk.mjs";
import { changedFiles } from "./what-to-check.mjs";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const ask = (command, ...args) => execFileSync(command, args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 });
const seconds = from => ((performance.now() - from) / 1000).toFixed(1) + " s";

const began = performance.now();
let since = "HEAD", files = changedFiles(cwd, since);
if (files.length === 0) {
  since = ask("git", "merge-base", ORIGINS, "HEAD").trim();
  files = changedFiles(cwd, since);
}
const { packages } = JSON.parse(ask("cargo", "metadata", "--format-version=1", "--locked", "--no-deps"));
const { steps, untested } = nearest(cwd, packages, files, file => touched(cwd, since, file));
console.log(`${files.length} files differ from ${since === "HEAD" ? "the last commit" : since.slice(0, 7)}.`);

const running = new Set();
for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, () => { running.forEach(child => child.kill()); process.exit(1); });

function run([command, ...args]) {
  const from = performance.now(), said = [];
  const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"], env: { CARGO_BUILD_JOBS: "4", ...process.env } });
  running.add(child);
  for (const out of [child.stdout, child.stderr]) out.on("data", part => said.push(part));
  return new Promise((done) => {
    child.on("error", error => done(error.message));
    child.on("close", (code, signal) => done(code ?? signal));
  }).then((ended) => {
    running.delete(child);
    return { ended, took: seconds(from), said: Buffer.concat(said).toString() };
  });
}

// Those of cargo wait for each other anyway, and types are what is wrong most often.
const lines = Map.groupBy(steps, ({ command }) => command[0] === "cargo" ? "cargo" : command);
const passed = await Promise.all([...lines.values()].map(async (line) => {
  for (const { name, command } of line) {
    const { ended, took, said } = await run(command);
    // Cargo is content with a name that no test has.
    const ran = [...said.matchAll(/^test result: ok\. (\d+) passed/gm)].reduce((all, [, number]) => all + Number(number), 0);
    const count = ran > 0 ? `, ${ran} tests` : /^test result: /m.test(said) ? ", but no test ran" : "";
    console.log(`${ended === 0 ? "pass" : "FAIL"} ${took.padStart(7)}  ${name}${count}`);
    if (ended === 0) continue;
    const { line, text, isCut } = brief(said, 60);
    console.log(`\n${line}\n\n${text}\n${isCut ? "\nThis is a part. All of it: " : "\nAgain: "}mise exec -- ${command.join(" ")}\n`);
    return false;
  }
  return true;
}));
if (untested.length > 0) console.log(`No test is near enough to ${untested.join(", ")}.`);
const verdict = steps.length === 0 ? "NOTHING WAS CHECKED" : passed.every(Boolean) ? "Nothing near it is broken" : "BROKEN";
console.log(`${verdict}, after ${seconds(began)}. Before the handoff: mise exec -- node scripts/check.mjs --changed`);
process.exitCode = steps.length === 0 ? 2 : passed.every(Boolean) ? 0 : 1;
