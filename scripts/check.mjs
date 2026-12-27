// Runs the checks side by side and ends with a list of all of them.
//
//   node scripts/check.mjs                    everything that needs no browser
//   node scripts/check.mjs --changed [base]   only what the changes since `base` need
//   --browser                                 also the browser tests that belong to it
//   --verbose                                 also the output of what passed, and all of what failed
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { availableParallelism, release } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { brief } from "./first-wrong.mjs";
import { testsWith } from "./rust-files.mjs";
import { changedFiles, EVERY_KIND, READS_THE_PAGE, whatToCheck } from "./what-to-check.mjs";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const ask = (command, ...args) => execFileSync(command, args, { cwd, encoding: "utf8", maxBuffer: 1 << 28 });

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: { changed: { type: "boolean" }, browser: { type: "boolean" }, verbose: { type: "boolean" } },
});
if (positionals.length > (flags.changed ? 1 : 0)) {
  console.error("Usage: node scripts/check.mjs [--changed [base]] [--browser] [--verbose]");
  process.exit(2);
}

// Under WSL, Ubuntu's disk is a file that grows on C:, and Linux does not see when that one is full.
for (const disk of [cwd, "/mnt/c"]) {
  if (disk !== cwd && !(/microsoft/i.test(release()) && existsSync(disk))) continue;
  // Not Node's statfs: it leaves out the unit that Linux counts in, and said 256 times too much of a folder shared with a container.
  const free = ask("df", "-Pk", disk).match(/\s(-?\d+)\s+\d+%\s/)?.[1] / 2 ** 20;
  if (free >= 25) continue;
  const help = disk === cwd ? "Run node scripts/tidy.mjs to see what can go." : "Clearing files in Ubuntu gives nothing back to Windows until its owner compacts the disk of WSL.";
  console.error(`Only ${Math.floor(free)} GB free${disk === cwd ? "" : " on C:"}. ${free < 10 ? "Checks need at least 10 GB." : "Aim for 25 GB."} ${help}`);
  if (free < 10) process.exit(73);
}

let compared;
const { packages, target_directory } = JSON.parse(ask("cargo", "metadata", "--format-version=1", "--locked", "--no-deps"));
const uses = Object.fromEntries(packages.map(p => [p.name, p.dependencies.filter(d => d.path).map(d => d.name)]));
const need = whatToCheck(flags.changed ? filesSince(positionals[0]) : ["everything"], uses, file => testsWith(cwd, packages, file));
const long = need.killed || need.rust.length === packages.length;
if (flags.changed) {
  const { unknown } = need;
  if (long) {
    const why = unknown.length > 0 ? `Everything runs, because nobody said what these need: ${unknown.slice(0, 5).join(", ")}`
      : need.killed ? "This runs killed-host, which takes minutes" : "This runs the tests of every crate";
    console.log(`${why}. It is no short job, so it belongs behind the lock for heavy ones, see AGENTS.md.`);
  }
  console.log(compared);
}

function filesSince(given) {
  const refuse = (why) => {
    console.error(why);
    process.exit(2);
  };
  const known = (name) => {
    try {
      return ask("git", "rev-parse", "--verify", "--quiet", name + "^{commit}").trim();
    } catch {
      return undefined;
    }
  };
  const base = given ?? ["origin/next", "next"].find(known);
  if (!base || !known(base)) refuse(`There is no commit ${base ?? "origin/next or next"} to compare with. Name one after --changed.`);
  let since;
  try {
    since = ask("git", "merge-base", base, "HEAD").trim();
  } catch {
    refuse(`This copy knows no commit that it shares with ${base}. Fetch more of its history, or name another one after --changed.`);
  }
  const files = changedFiles(cwd, since);
  if (files.length === 0) refuse(`Nothing differs from ${base}, so there is nothing to check. Name what to compare with after --changed.`);
  compared = `${files.length} files differ from ${since.slice(0, 7)}, where this left ${base}.`;
  return files;
}

const leftOut = [];
const steps = [];
/** `after` names steps that have to pass first. `alone` waits until nothing else runs. */
const step = (name, command, more = {}) => steps.push({ name, command, after: [], ...more });
const python = ["uv", "run", "--python", "3.13.12"];

step("Repository", [process.execPath, "scripts/check-repo.mjs"]);
step("Script: near", [process.execPath, "--test", "scripts/first-wrong.test.mjs", "scripts/nearest.test.mjs"]);
step("Format", ["cargo", "fmt", "--all", "--", "--check"]);

// Before the others, because the tests take the longest.
if (need.rust.length > 0 || need.tests.length > 0) {
  const programs = [...new Set(need.tests.map(one => one.target))].flatMap(name => ["--test", name]);
  const chosen = need.rust.length === packages.length || programs.length > 0 ? ["--workspace"] : need.rust.flatMap(name => ["-p", name]);
  const cargo = (what, ...args) => ["cargo", what, "--locked", ...chosen, ...programs, "--all-features", ...args];
  step("Rust: build the tests", cargo("test", "--no-run"));
  const after = ["Rust: build the tests"];
  // With half as many again it took 226 s and not 243 s on 16 cores, but some tests then came too late.
  const most = process.env.RUST_TEST_THREADS ? 3 * process.env.RUST_TEST_THREADS : long ? availableParallelism() : 9;
  step("Rust: the tests", [process.execPath, "scripts/rust-tests.mjs", "--at-once", String(most), ...(need.killed ? [] : ["--without", "killed-host"]),
    ...(flags.verbose ? ["--verbose"] : []), "--", ...chosen, ...programs, "--all-features"], { after });
  step("Script: Rust tests", [process.execPath, "--test", "scripts/rust-tests.test.mjs"]);
  if (programs.length === 0) step("Rust: in the documentation", cargo("test", "--doc"), { after });
  step("Rust: lint", cargo("clippy", ...(programs.length > 0 ? [] : ["--all-targets"]), "--", "-D", "warnings", "-F", "unsafe-code"), { after });
}

if (need.contracts) step("Contracts", [...python, "--locked", "scripts/check-contracts.py"]);
else leftOut.push("Contracts");
for (const name of need.kinds) step(`Kind: ${name}`, [process.execPath, `kinds/${name}/check.mjs`]);
const still = EVERY_KIND.filter(name => !need.kinds.includes(name));
if (still.length > 0) leftOut.push(`The own tests of the kinds ${still.join(", ")}`);
if (need.runners) {
  step("T3 Code plugin: answers", [...python, "--with", "jsonschema", "runners/t3-code/trial/answers.py"]);
  step("T3 Code plugin: log", [process.execPath, "--disable-warning=ExperimentalWarning", "--test", "runners/t3-code/trial/log.test.mjs"]);
  step("Omnigent plugin: accounts", [...python, "--with", "jsonschema", "runners/omnigent/trial/accounts.py"]);
  step("Omnigent plugin: contract", ["env", "ORCHARD_RUNNER_BENCH=runners/omnigent/trial/bench.py", ...python, "--locked", "scripts/check-contracts.py", "RunnerCases"]);
  leftOut.push("What needs T3 Code itself. If the change can matter there, runners/t3-code/README.md has the commands.");
} else leftOut.push("The own tests of the plugins for T3 Code and Omnigent");
if (need.pack) step("Skill pack", [...python, "--no-project", "scripts/pack-engineering.py", "--check"]);
else leftOut.push("Skill pack");
if (need.callers) step("Script: callers", [process.execPath, "--test", "scripts/callers.test.mjs"]);
else leftOut.push("The tests of scripts/callers.mjs");
if (need.tidy) step("Script: tidy", [process.execPath, "--test", "scripts/tidy.test.mjs"]);
else leftOut.push("The tests of scripts/tidy.mjs");
if (need.join) step("Script: join", [process.execPath, "--test", "scripts/join.test.mjs"]);
else leftOut.push("The tests of scripts/join.mjs");

if (need.page && !["orchard-host", "orchard-packs"].every(name => need.rust.includes(name))) {
  step("Rust: what reads the page", ["cargo", "test", "--locked", "--all-features", ...READS_THE_PAGE]);
}
if (need.rust.includes("orchard-host") && !need.killed) {
  leftOut.push("A Host that dies at any moment. If the change can matter there:",
    "  mise exec -- cargo test --locked -p orchard-host --test killed-host");
}
if (need.tests.length > 0) leftOut.push("The journeys that this change is no part of");
const quiet = packages.map(p => p.name).filter(name => !need.rust.includes(name));
if (quiet.length > 0) leftOut.push(`Rust lint and tests of ${quiet.join(", ")}`);

if (need.web) step("Web", [process.execPath, "web/scripts/check.mjs"]);
else leftOut.push("Web");

const specs = need.browser.filter(name => name !== "host" && name !== "panel");
const browser = [
  ...(specs.length > 0 ? [`pnpm --dir web test:browser ${specs.join(" ")}`] : []),
  ...(need.browser.includes("host") ? ["pnpm --dir web test:host"] : []),
  ...(need.browser.includes("panel") ? ["pnpm --dir web test:panel"] : []),
];
// Other computers can lack what Safari's engine needs, so without this nobody would try it before a merge.
const always = process.platform === "darwin" ? browser.filter(line => line.endsWith(" test:panel")) : [];
for (const line of flags.browser ? browser : always) step(line.replace("pnpm --dir web ", "Browser: "), line.split(" "), { alone: true });
if (!flags.browser) {
  const others = browser.filter(line => !always.includes(line));
  if (always.length > 0) console.log("On a Mac this also runs the tests of a panel's closed frame, because Safari's engine may be missing elsewhere.");
  leftOut.push((always.length > 0 ? "The other browser tests" : "Browser tests") + (others.length > 0 ? ". These fit, or add --browser:" : ""));
  leftOut.push(...others.map(line => `  mise exec -- ${line}`));
}

if ((need.web || flags.browser || always.length > 0) && !existsSync(cwd + "web/node_modules/.modules.yaml")) {
  console.error("The web packages are not installed. Run this once, then check again:\n\n  mise exec -- pnpm --dir web install --frozen-lockfile\n");
  process.exit(1);
}

const MOST = 3;
// Many tests start whole programs. With ten threads for each file, some of them came too late.
// A short job leaves room for others on the same computer, because it does not wait for them.
const env = { ...(!long && { CARGO_BUILD_JOBS: "3" }), RUST_TEST_THREADS: long ? "5" : "3", ...process.env };
const seconds = (from) => ((performance.now() - from) / 1000).toFixed(1).padStart(6) + " s";
const started = performance.now();
const running = new Set();

function run(one) {
  running.add(one);
  one.is = "running";
  const from = performance.now();
  const [command, ...args] = one.command;
  // In a group of its own, so that stopping it also reaches what it started.
  const child = one.child = spawn(command, args, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const output = [];
  child.stdout.on("data", part => output.push(part));
  child.stderr.on("data", part => output.push(part));
  child.on("error", error => output.push(Buffer.from(error.message + "\n")));
  const ended = (code) => {
    if (!running.delete(one)) return;
    one.is = code === 0 ? "pass" : "FAIL";
    one.took = seconds(from);
    const said = Buffer.concat(output).toString();
    if (code !== 0) one.wrong = brief(said).line;
    if (flags.verbose) console.log(`\n== ${one.name}: ${one.command.join(" ")}\n${said}`);
    else if (code !== 0) console.log(`\n${one.name}: ${one.wrong}\n\n== ${one.name}: ${one.command.join(" ")}\n${short(one, said)}`);
    let test;
    for (const line of said.split("\n")) {
      test = line.match(/^---- (.+) stdout ----$/)?.[1] ?? test;
      // The name of the test can stand before it in the same line.
      const at = line.indexOf("Not tried: ");
      if (at >= 0) leftOut.push(`${[one.name, test].filter(Boolean).join(", ")}. ${line.slice(at)}`);
    }
    console.log(`${one.is} ${one.took}  ${one.name}`);
    next();
  };
  child.on("close", ended);
  // Something it left behind can hold its output open for good.
  child.on("exit", code => setTimeout(() => {
    child.stdout.destroy();
    child.stderr.destroy();
    ended(code);
  }, 5000).unref());
}

/** What somebody has to read. The rest is in a file, because an agent pays for each line that it sees. */
function short(one, said) {
  const { text, isCut } = brief(said);
  if (!isCut) return text;
  const folder = join(target_directory, "check");
  const file = join(folder, one.name.replaceAll(/[^\w-]+/g, "-") + ".log");
  try {
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, said);
  } catch {
    return said;
  }
  return `${text}\n\nThis is a part. All of it is in ${file}`;
}

let stopped = false;
function signal(name) {
  for (const { child } of running) {
    try {
      process.kill(-child.pid, name);
    } catch (error) {
      if (error.code !== "ESRCH" && error.code !== "EPERM") throw error;
    }
  }
}
for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(name, () => {
    stopped = true;
    signal(name);
    setTimeout(() => signal("SIGKILL"), 10_000).unref();
  });
}

function next() {
  const is = (name) => steps.find(one => one.name === name).is;
  for (const one of steps.filter(one => !one.is)) {
    if (stopped || one.after.some(name => ["FAIL", "not run"].includes(is(name)))) {
      one.is = "not run";
      continue;
    }
    if (one.alone ? running.size > 0 : running.size >= MOST || [...running].some(other => other.alone)) continue;
    if (one.after.every(name => is(name) === "pass")) run(one);
  }
  if (running.size === 0) end();
}

function end() {
  console.log(`\nAll of it, ${seconds(started).trim()}:`);
  for (const one of steps) console.log(`${one.is.padEnd(7)} ${one.took ?? " ".repeat(8)}  ${one.name}`);
  const wrong = steps.filter(one => one.wrong);
  if (wrong.length > 0) console.log(`\nWrong:\n${wrong.map(one => `  ${one.name}: ${one.wrong}`).join("\n")}`);
  if (leftOut.length > 0) console.log(`\nLeft out, so this is not the whole suite:\n${leftOut.map(what => "  " + what).join("\n")}`);
  process.exitCode = steps.every(one => one.is === "pass") ? 0 : 1;
}

next();
