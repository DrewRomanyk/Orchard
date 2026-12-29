// Whether a failure comes from a change or was in main before it:
//
//   node scripts/on-trunk.mjs <number>                   plays each test that failed in the quick check of this pull request on the newest main and
//                                                        on its last commit, equally often, and writes both down there
//   node scripts/on-trunk.mjs since "<file> › <name>"    says since which merge into main this test fails
//
// Only what it wrote down lets merge.mjs merge with a red quick check. A failing test is of the change until it failed on main too, and there at
// least as often. A test that the change brings has to pass each time if the check did not repeat it. A safety test always stops the merge, see
// guards.mjs, so nobody needs this for one. It has a copy and a cache of its own, ~/.cache/orchard/on-trunk, and waits for the lock for heavy jobs.
// docs/decisions/005-join.md has the reasons.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { keyOf } from "./chance.mjs";
import { commitFromHere, handedOn, refuse, Refused } from "./from-here.mjs";
import { ORIGINS, TRUNK } from "./trunk.mjs";
import { FAILED, hidden, HIDDEN, lastLinux, MERGES, mergesIn, sinceGood } from "./what-ran.mjs";

const cache = join(homedir(), ".cache/orchard"), copy = join(cache, "on-trunk");
/** How often each test plays on either commit, and how many of those at once. One that fails now and then has to show it. */
const TIMES = 10, AT_ONCE = 5;
const short = sha => sha.slice(0, 7);

/**
 * What failed in this check of a commit, as GitHub's own job left it there. `check` is the status, and its page has to be that of the list: a newer check can
 * have failed in something else and left no list. `unnamed` has the steps whose failure no test explains and those that never ran, and `unrepeated` the places
 * of the tests that the change brings and that did not run several times.
 */
export function failedAt(gh, commit, check) {
  const { check_runs } = JSON.parse(gh("api", `repos/{owner}/{repo}/commits/${commit}/check-runs?check_name=${encodeURIComponent(FAILED)}&per_page=100`));
  return check_runs.filter(one => one.app?.slug === "github-actions").toSorted((a, b) => b.id - a.id).flatMap(({ output }) => {
    try {
      return [JSON.parse(HIDDEN("failed").exec(output.text)[1])];
    } catch {
      return [];
    }
  }).find(one => one.page && one.page === check.target_url && Array.isArray(one.unrepeated));
}

/** What was played for this commit last, by the comments of those who may write to the repository. */
export const playedFor = (comments, head) => comments.flatMap(({ body }) => {
  try {
    return [JSON.parse(HIDDEN("on-trunk").exec(body.replaceAll("\r", ""))[1])];
  } catch {
    return [];
  }
}).findLast(one => one.head === head && /^[0-9a-f]{40}$/.test(one.trunk));

/** Whether both numbers say that this failure was in `main` before the change. */
export const isOfTrunk = ({ trunk, here } = {}) => trunk?.failed > 0 && trunk.of >= TIMES && here?.of === trunk.of && here.failed <= trunk.failed;
const isSame = (one, other) => keyOf(one) === keyOf(other) && one.project === other.project;
/** Of these tests the ones that nobody showed to fail on `main` too. */
export const notShown = (tests, played) => tests.filter(test => !isOfTrunk(played?.tests.find(one => isSame(one, test))));

/** Of these places the ones whose tests nobody showed to pass each time on the change. */
export const notRepeated = (places, played) => places.filter(place => !(played?.repeated ?? []).some(({ place: its, here }) => its === place && here.of >= TIMES && here.failed === 0));
/** The test at a place, in the words of repeat.mjs. A place can stand for a whole file, or in Rust for a module of it. */
export function testAt(place) {
  const [, spec, line] = /^(tests\/(?:browser|host)\/[\w.-]+\.spec\.ts)(?::(\d+))?$/.exec(place) ?? [], [, file, name] = /^(\S+\.rs) ([\w:]+|(?:\w+::)*\*)$/.exec(place) ?? [];
  return spec ? { file: `web/${spec}`, line: line && Number(line) } : file && { file, name };
}

const exactly = text => text.replaceAll(/[\\^$.*+?()[\]{}|]/g, "\\$&");
/** The command that plays one test of the copy, with the file in which it says what came of it. */
export function commandFor({ file, name, project, line }, report, crateOf) {
  if (file.endsWith(".rs")) {
    const [, crate] = /^crates\/([^/]+)\/src\//.exec(file) ?? [], which = !crate ? ["--workspace", "--test", basename(file, ".rs")] : ["-p", crateOf(crate), /\/lib\.rs$/.test(file) ? "--lib" : "--bins"];
    return ["node", "scripts/rust-tests.mjs", "--at-once", String(AT_ONCE), "--times", String(TIMES), "--limit", "600", "--write", report, "--only", `${file} ${name}`, "--", ...which, "--all-features"];
  }
  const [, folder] = /^web\/tests\/(browser|host)\//.exec(file) ?? [];
  if (!folder) return undefined;
  return ["pnpm", "--dir", "web", `test:${folder}`, `${file.slice("web/".length)}${line ? `:${line}` : ""}`, ...(project ? [`--project=${project}`] : []), ...(name ? ["--grep", ` ${exactly(name.replaceAll(" › ", " "))}( @\\S+)*$`] : []),
    "--repeat-each", String(TIMES), "--workers", String(AT_ONCE), "--output", "test-results/on-trunk", "--reporter", "list,json"];
}

/** What Playwright says if no browser began. Then a test fails on every commit, and that says nothing about one. */
const NO_BROWSER = /browserType\.launch\w*:|Executable doesn't exist/;
/** How often the test ran and failed there, by its own report. Nothing if it says that something else went wrong too, or if its browser never began. */
export function countIn(said, test, root) {
  if (test.file.endsWith(".rs")) {
    const its = said.files[test.file];
    return said.isWhole ? { of: its?.ran ?? 0, failed: its?.wrong ?? 0 } : undefined;
  }
  if (said.errors.length > 0) return undefined;
  const isIt = ({ title, file, line }, above) => relative(root, resolve(said.config.rootDir, file)) === test.file && (test.name ? [...above, title].join(" › ") === test.name : !test.line || line === test.line);
  const look = (suite, above) => [
    ...(suite.specs ?? []).filter(one => isIt(one, above)).flatMap(({ title, tests }) => tests.map(one => ({ ...one, says: [...above, title].join(" › ") }))),
    ...(suite.suites ?? []).flatMap(inner => look(inner, [...above, inner.title])),
  ];
  const all = said.suites.flatMap(suite => look(suite, [])).filter(({ projectName }) => !test.project || projectName === test.project), its = all.filter(({ status }) => status !== "skipped");
  // One that ran on no device stands for all at this place, because the others would hide it.
  if (all.some(({ says }) => !its.some(one => one.says === says))) return { of: 0, failed: 0 };
  if (its.some(({ results = [] }) => results.some(({ errors = [] }) => errors.some(({ message }) => NO_BROWSER.test(message))))) return undefined;
  return { of: its.length, failed: its.filter(({ status }) => status !== "expected").length };
}

const root = fileURLToPath(new URL("../", import.meta.url));
const ask = (command, args, cwd = root) => execFileSync(command, args, { cwd, encoding: "utf8", timeout: 120_000, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] }).trim();
// Git may start no script of a branch, whatever somebody has set for theirs.
const QUIET = ["-c", "core.hooksPath=/dev/null"];
const gh = (...args) => ask("gh", args), git = (...args) => ask("git", [...QUIET, ...args]), inCopy = (...args) => ask("git", [...QUIET, ...args], copy);
const fetch = (...shas) => git("-c", "url.https://github.com/.insteadOf=git@github.com:", "-c", "url.https://github.com/.insteadOf=ssh://git@github.com/", "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
  "fetch", "--quiet", "origin", `+refs/heads/${TRUNK}:refs/remotes/${ORIGINS}`, ...shas);
const statusesOf = commit => JSON.parse(gh("api", `repos/{owner}/{repo}/commits/${commit}/statuses?per_page=100`));
// The code of a branch gets no token, nor the lock that this holds.
const env = { ...handedOn(process.env), CARGO_TARGET_DIR: join(copy, "target") };

/** Puts the copy at this commit. */
function goTo(commit) {
  if (!existsSync(copy)) git("worktree", "add", "--quiet", "--detach", copy, commit);
  if (inCopy("status", "--porcelain")) refuse(`Somebody changed files in ${copy}. Look at them first.`);
  inCopy("checkout", "--quiet", "--detach", commit);
  // As github/checks.mjs does. Without its browser each test of the page would fail on both commits.
  for (const [what, ...command] of [["packages", "install", "--frozen-lockfile"], ["browser", "exec", "playwright", "install", "chromium"]]) {
    if (spawnSync("mise", ["exec", "--", "pnpm", "--dir", "web", ...command], { cwd: copy, env, stdio: ["ignore", "ignore", "inherit"] }).status !== 0) refuse(`The ${what} of the page could not be installed at ${short(commit)}.`);
  }
}
function play(test, commit, says = keyOf(test)) {
  const report = join(copy, "target/on-trunk.json");
  mkdirSync(join(copy, "target"), { recursive: true });
  rmSync(report, { force: true });
  const command = commandFor(test, report, crate => /^name = "(.+)"$/m.exec(readFileSync(join(copy, "crates", crate, "Cargo.toml"), "utf8"))[1]);
  if (!command) refuse(`Nobody can play ${says} by itself.`);
  if (!existsSync(join(copy, test.file))) return { of: 0, failed: 0 };
  console.log(`\n${short(commit)}: ${says}, ${TIMES} times`);
  spawnSync("mise", ["exec", "--", ...command], { cwd: copy, env: { ...env, PLAYWRIGHT_JSON_OUTPUT_FILE: report }, stdio: ["ignore", "inherit", "inherit"] });
  const its = existsSync(report) ? countIn(JSON.parse(readFileSync(report, "utf8")), test, copy) : undefined;
  if (!its) refuse(`Nobody knows how ${says} ended at ${short(commit)}, because it did not get so far. The lines above say why.`);
  console.log(`It failed ${its.failed} of ${its.of} times.`);
  return its;
}

function compare(number) {
  const head = commitFromHere(gh, number), check = lastLinux(statusesOf(head));
  if (check?.state !== "failure") refuse(`The last quick check of ${short(head)} is not red.`);
  const failed = failedAt(gh, head, check) ?? refuse(`The last quick check of ${short(head)} left no names of tests that failed.`);
  if (failed.unnamed.length > 0) refuse(`In ${failed.unnamed.join(", ")} more is wrong than the names of tests say, so this is of the change.`);
  if (failed.tests.length === 0) refuse(`No test failed at ${short(head)}.`);
  const again = failed.unrepeated.map(place => ({ place, test: testAt(place) ?? refuse(`Nobody can play ${place} by itself, and the check did not repeat it.`) }));
  fetch(head);
  const trunk = git("rev-parse", ORIGINS);
  goTo(trunk);
  const tests = failed.tests.map(({ file, name, project }) => ({ file, name, project })).map(test => ({ ...test, trunk: play(test, trunk) })), some = tests.filter(test => test.trunk.failed > 0);
  if (some.length + again.length > 0) goTo(head);
  for (const test of some) test.here = play(test, head);
  // What failed on both does not say how the tests of the change itself do, and the check repeats none once something failed.
  const repeated = again.map(({ place, test }) => ({ place, here: play(test, head, place) })), open = notRepeated(failed.unrepeated, { repeated });
  const row = test => `| ${keyOf(test).replaceAll("|", "\\|")}${test.project ? ` (${test.project})` : ""} | ${test.trunk.of === 0 ? "not there" : `${test.trunk.failed} of ${test.trunk.of}`} | ${test.here ? `${test.here.failed} of ${test.here.of}` : "not played"} | ${isOfTrunk(test) ? TRUNK : "this change"} |`;
  // merge.mjs takes every comment that begins otherwise for a possible no.
  const says = ["Answer: each test that failed in the quick check, played again:", "", `| Test | Failed on ${TRUNK}, ${short(trunk)} | Failed here, ${short(head)} | Counts for |`, "|---|---|---|---|", ...tests.map(row),
    ...(repeated.length > 0 ? ["", "Tests that this change brings and that the check did not repeat:", "", ...repeated.map(({ place, here }) => `- ${place} failed ${here.failed} of ${here.of} times${open.includes(place) ? `, and has to pass ${TIMES} of ${TIMES}` : ""}`)] : [])].join("\n");
  gh("pr", "comment", number, "--body", `${says}\n\n${hidden({ head, trunk, tests, repeated }, "on-trunk")}`);
  console.log(`\n${says}`);
  if (tests.some(test => !isOfTrunk(test))) refuse(`\nNot every failure was in ${TRUNK} before.`);
  if (open.length > 0) refuse("\nNot every test that this change brings passed each time.");
}

function since(key) {
  const [file, ...name] = (key ?? "").split(" › "), test = { file, name: name.join(" › ") };
  if (!test.name) refuse('Name the test as the check does: "<file> › <name>".');
  fetch();
  const some = sinceGood(git, statusesOf, ORIGINS) ?? refuse(`None of the last 50 commits of ${TRUNK} passed the whole, so nobody knows where to begin.`);
  const fails = (commit) => {
    goTo(commit);
    return play(test, commit).failed > 0;
  };
  if (some.length === 1 || !fails(some[0])) return console.log(`\nIt does not fail at the newest ${TRUNK}, ${short(some[0])}.`);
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
    if (!/^\d+$/.test(given[0] ?? "") && given[0] !== "since") refuse('Usage: node scripts/on-trunk.mjs <number of a pull request> | since "<file> › <name>"');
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
