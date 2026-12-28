// Whether a failure comes from a change or was in next before it:
//
//   node scripts/on-next.mjs <number>                    plays each test that failed in the quick check of this pull request on the newest next and
//                                                        on its last commit, equally often, and writes both down there
//   node scripts/on-next.mjs since "<file> › <name>"     says since which merge into next this test fails
//
// Only what it wrote down lets merge.mjs merge with a red quick check. A failing test is of the change until it failed on next too, and there at
// least as often. A safety test always stops the merge, see guards.mjs, so nobody needs this for one. It has a copy and a cache of its own,
// ~/.cache/orchard/on-next, and waits for the lock for heavy jobs. docs/decisions/005-join.md has the reasons.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { keyOf } from "./chance.mjs";
import { FAILED, hidden, HIDDEN, lastLinux, MERGES, mergesIn, PASSED_THE_WHOLE } from "./what-ran.mjs";

const cache = join(homedir(), ".cache/orchard"), copy = join(cache, "on-next");
/** How often each test plays on either commit, and how many of those at once. One that fails now and then has to show it. */
const TIMES = 10, AT_ONCE = 5;
const short = sha => sha.slice(0, 7);

/** What failed in the last quick check of a commit, as github/checks.mjs left it there. `unnamed` has the steps whose failure no test explains, and `waiting` those that never ran. */
export function failedAt(gh, commit) {
  const { check_runs } = JSON.parse(gh("api", `repos/{owner}/{repo}/commits/${commit}/check-runs?check_name=${encodeURIComponent(FAILED)}&per_page=100`));
  const text = check_runs.toSorted((a, b) => b.id - a.id)[0]?.output.text ?? "";
  try {
    return JSON.parse(HIDDEN("failed").exec(text)[1]);
  } catch {
    return undefined;
  }
}

/** What was played for this commit last, by the comments of those who may write to the repository. */
export const playedFor = (comments, head) => comments.flatMap(({ body }) => {
  try {
    return [JSON.parse(HIDDEN("on-next").exec(`${body.replaceAll("\r", "")}`)[1])];
  } catch {
    return [];
  }
}).findLast(one => one.head === head);

/** Whether both numbers say that this failure was in next before the change. */
export const isOfNext = ({ next, here } = {}) => next?.failed > 0 && next.of > 0 && here?.of === next.of && here.failed <= next.failed;
const isSame = (one, other) => keyOf(one) === keyOf(other) && one.project === other.project;
/** Of these tests the ones that nobody showed to fail on next too. */
export const notShown = (tests, played) => tests.filter(test => !isOfNext(played?.tests.find(one => isSame(one, test))));

/** The commits of `next`, the newest first, down to the last one that passed the whole, which stands at the end. Nothing if none of these did. */
export function sinceGood(git, statusesOf, at) {
  const some = git("rev-list", "--first-parent", "-n", "50", at).split("\n"), good = some.findIndex(one => lastLinux(statusesOf(one))?.description.startsWith(PASSED_THE_WHOLE));
  return good < 0 ? undefined : some.slice(0, good + 1);
}

const exactly = text => text.replaceAll(/[\\^$.*+?()[\]{}|]/g, "\\$&");
/** The command that plays one test of the copy, with the file in which it says what came of it. */
export function commandFor({ file, name, project }, report, crateOf) {
  if (file.endsWith(".rs")) {
    const [, crate] = /^crates\/([^/]+)\/src\//.exec(file) ?? [], which = !crate ? ["--workspace", "--test", basename(file, ".rs")] : ["-p", crateOf(crate), /\/lib\.rs$/.test(file) ? "--lib" : "--bins"];
    return ["node", "scripts/rust-tests.mjs", "--at-once", String(AT_ONCE), "--times", String(TIMES), "--limit", "600", "--write", report, "--only", `${file} ${name}`, "--", ...which, "--all-features"];
  }
  const [, folder] = /^web\/tests\/(browser|host)\//.exec(file) ?? [];
  if (!folder) return undefined;
  return ["pnpm", "--dir", "web", `test:${folder}`, file.slice("web/".length), ...(project ? [`--project=${project}`] : []), "--grep", ` ${exactly(name.replaceAll(" › ", " "))}( @\\S+)*$`,
    "--repeat-each", String(TIMES), "--workers", String(AT_ONCE), "--output", "test-results/on-next", "--reporter", "list,json"];
}

/** How often the test ran and failed there, by its own report. Nothing if it says that something else went wrong too. */
export function countIn(said, test, root) {
  if (test.file.endsWith(".rs")) {
    const its = said.files[test.file];
    return said.isWhole ? { of: its?.ran ?? 0, failed: its?.wrong ?? 0 } : undefined;
  }
  if (said.errors.length > 0) return undefined;
  const look = (suite, above) => [
    ...(suite.specs ?? []).filter(({ title, file }) => keyOf({ file: relative(root, resolve(said.config.rootDir, file)), name: [...above, title].join(" › ") }) === keyOf(test)).flatMap(one => one.tests),
    ...(suite.suites ?? []).flatMap(inner => look(inner, [...above, inner.title])),
  ];
  const its = said.suites.flatMap(suite => look(suite, [])).filter(({ projectName, status }) => (!test.project || projectName === test.project) && status !== "skipped");
  return { of: its.length, failed: its.filter(({ status }) => status !== "expected").length };
}

class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };
const root = fileURLToPath(new URL("../", import.meta.url));
const ask = (command, args, cwd = root) => execFileSync(command, args, { cwd, encoding: "utf8", timeout: 120_000, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }).trim();
const gh = (...args) => ask("gh", args), git = (...args) => ask("git", args), inCopy = (...args) => ask("git", args, copy);
const fetch = (...shas) => git("-c", "url.https://github.com/.insteadOf=git@github.com:", "-c", "url.https://github.com/.insteadOf=ssh://git@github.com/", "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
  "fetch", "--quiet", "origin", "+refs/heads/next:refs/remotes/origin/next", ...shas);
const statusesOf = commit => JSON.parse(gh("api", `repos/{owner}/{repo}/commits/${commit}/statuses?per_page=100`));
const env = { ...process.env, CARGO_TARGET_DIR: join(copy, "target") };

/** Puts the copy at this commit. */
function goTo(commit) {
  if (!existsSync(copy)) git("worktree", "add", "--quiet", "--detach", copy, commit);
  if (inCopy("status", "--porcelain")) refuse(`Somebody changed files in ${copy}. Look at them first.`);
  inCopy("checkout", "--quiet", "--detach", commit);
  if (spawnSync("mise", ["exec", "--", "pnpm", "--dir", "web", "install", "--frozen-lockfile"], { cwd: copy, env, stdio: ["ignore", "ignore", "inherit"] }).status !== 0) refuse(`The packages of the page could not be installed at ${short(commit)}.`);
}
function play(test, commit) {
  const report = join(copy, "target/on-next.json");
  mkdirSync(join(copy, "target"), { recursive: true });
  rmSync(report, { force: true });
  const command = commandFor(test, report, crate => /^name = "(.+)"$/m.exec(readFileSync(join(copy, "crates", crate, "Cargo.toml"), "utf8"))[1]);
  if (!command) refuse(`Nobody can play ${keyOf(test)} by itself.`);
  if (!existsSync(join(copy, test.file))) return { of: 0, failed: 0 };
  console.log(`\n${short(commit)}: ${keyOf(test)}, ${TIMES} times`);
  spawnSync("mise", ["exec", "--", ...command], { cwd: copy, env: { ...env, PLAYWRIGHT_JSON_OUTPUT_FILE: report }, stdio: ["ignore", "inherit", "inherit"] });
  const its = existsSync(report) ? countIn(JSON.parse(readFileSync(report, "utf8")), test, copy) : undefined;
  if (!its) refuse(`Nobody knows how ${keyOf(test)} ended at ${short(commit)}, because it did not get so far. The lines above say why.`);
  console.log(`It failed ${its.failed} of ${its.of} times.`);
  return its;
}

function compare(number) {
  const { headRefOid: head } = JSON.parse(gh("pr", "view", number, "--json", "headRefOid"));
  fetch(head);
  const next = git("rev-parse", "origin/next"), failed = failedAt(gh, head) ?? refuse(`No quick check of ${short(head)} left the names of tests that failed.`);
  if (failed.unnamed.length > 0) refuse(`In ${failed.unnamed.join(", ")} more is wrong than the names of tests say, so this is of the change.`);
  if (failed.tests.length === 0) refuse(`No test failed at ${short(head)}.`);
  goTo(next);
  const tests = failed.tests.map(({ file, name, project }) => ({ file, name, project })).map(test => ({ ...test, next: play(test, next) })), some = tests.filter(test => test.next.failed > 0);
  if (some.length > 0) goTo(head);
  for (const test of some) test.here = play(test, head);
  const row = test => `| ${keyOf(test).replaceAll("|", "\\|")}${test.project ? ` (${test.project})` : ""} | ${test.next.of === 0 ? "not there" : `${test.next.failed} of ${test.next.of}`} | ${test.here ? `${test.here.failed} of ${test.here.of}` : "not played"} | ${isOfNext(test) ? "next" : "this change"} |`;
  const says = ["Each test that failed in the quick check, played again:", "", `| Test | Failed on next, ${short(next)} | Failed here, ${short(head)} | Counts for |`, "|---|---|---|---|", ...tests.map(row)].join("\n");
  gh("pr", "comment", number, "--body", `${says}\n\n${hidden({ head, next, tests }, "on-next")}`);
  console.log(`\n${says}`);
  if (tests.some(test => !isOfNext(test))) refuse("\nNot every failure was in next before.");
}

function since(key) {
  const [file, ...name] = (key ?? "").split(" › "), test = { file, name: name.join(" › ") };
  if (!test.name) refuse('Name the test as the check does: "<file> › <name>".');
  fetch();
  const some = sinceGood(git, statusesOf, "origin/next") ?? refuse("None of the last 50 commits of next passed the whole, so nobody knows where to begin.");
  const fails = (commit) => {
    goTo(commit);
    return play(test, commit).failed > 0;
  };
  if (some.length === 1 || !fails(some[0])) return console.log(`\nIt does not fail at the newest next, ${short(some[0])}.`);
  // The last one is good and the first one bad.
  let [bad, good] = [0, some.length - 1];
  while (good - bad > 1) {
    const at = Math.floor((bad + good) / 2);
    if (fails(some[at])) bad = at;
    else good = at;
  }
  const [{ says }] = mergesIn(git("log", "--no-walk", `--format=${MERGES}`, some[bad]));
  console.log(`\nIt fails since ${says}. The commit before that is ${short(some[good])}. If it fails only now and then, this can be wrong.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const given = process.argv.slice(2);
  try {
    if (!/^\d+$/.test(given[0] ?? "") && given[0] !== "since") refuse('Usage: node scripts/on-next.mjs <number of a pull request> | since "<file> › <name>"');
    if (process.env.ORCHARD_HAS_HEAVY_LOCK) given[0] === "since" ? since(given[1]) : compare(given[0]);
    else {
      mkdirSync(cache, { recursive: true });
      const [lock, ...how] = process.platform === "darwin" ? ["lockf", "-k"] : ["flock", "-o"];
      console.log("This waits for the lock for heavy jobs.");
      process.exitCode = spawnSync(lock, [...how, join(cache, "heavy.lock"), process.execPath, fileURLToPath(import.meta.url), ...given], { stdio: "inherit", env: { ...process.env, ORCHARD_HAS_HEAVY_LOCK: "1" } }).status ?? 1;
    }
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
