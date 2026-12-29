// Repeats a guarding test that failed once on `main` 20 times on a computer of GitHub that does nothing else. What comes out decides whether
// merging stays open, see failed-once.mjs, which reads it from the run itself. ONE FAILURE CLOSES MERGING, and no later pass takes that back.
//
//   node scripts/repeat-at-rest.mjs <the whole ID of the commit where it failed> "<file> › <test>" [--alone]
//
// `merge.mjs status` prints this line with both. It plays the whole file as a check does, because some tests fail only beside their
// neighbours. One round of it may take 90 seconds, so that all of them stay under half an hour. If it takes longer, the run says so and has
// played nothing that counts. Then --alone repeats only the test, and that run first shows that the file really takes too long.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOWS, TIMES, titleOf } from "./failed-once.mjs";
import { outside } from "./lane.mjs";
import { TRUNK } from "./trunk.mjs";
import { commandsOf, readWhat } from "./try.mjs";
import { count, failedByThemselves, whyFailed } from "./what-ran.mjs";

/** Seconds that one round of a whole file may take. */
export const MOST = 90;
const [WHOLE, ALONE] = HOWS;

/** What a key names, as try.mjs reads it. Only tests that a check tries again can have failed once: those of Rust and of the page. */
export function readKey(key, how) {
  const [, file, name] = /^(\S+) › (.+)$/.exec(key ?? "") ?? [];
  if (!file || !HOWS.includes(how)) throw new Error('Name the test as merge.mjs does: "<file> › <test>".');
  // Playwright writes the names of the groups around a test like that, and looks for them with spaces between.
  const what = readWhat({ tests: [how === WHOLE ? file : `${file} ${name.replaceAll(" › ", " ")}`] });
  if (!["rust", "page", "host"].includes(what.kind)) throw new Error("No check repeats a test of this kind, so it cannot have failed only once.");
  return { ...what, name };
}
/** The commands of one round. A name that passed has to stand in what they say. */
export function roundOf(what, packages) {
  const { install, build, play } = commandsOf(what, packages);
  return { before: [...install, ...build], play: play.map(one => what.kind === "rust" ? [...one.slice(0, 2), "--verbose", ...one.slice(2)] : one) };
}

const plain = text => text.replaceAll(/\x1b\[[\d;]*m/g, "");
/** Whether a round says that something failed. What only still ran when somebody stopped it did not. */
export const hasFailed = said => failedByThemselves(plain(said)).length > 0 || /^ +✘ +\d+ /m.test(plain(said));
/** What is wrong with a round, or nothing if all of it passed and the test was among it. */
export function wrongWith({ code, said, what: { kind, name } }) {
  const text = plain(said), { passed, failed } = count(text);
  if (code !== 0 || failed > 0 || hasFailed(text)) return { hasFailed: true, why: "Something failed." };
  // A test of Rust that found no way to try passes too, and only says so.
  const isIn = kind === "rust" ? text.split(/^(?=---- \S+ .+ (?:stdout|ignored) ----$)/m).some(part => /^---- \S+ (.+) stdout ----$/m.exec(part)?.[1] === name && !part.includes("Not tried: "))
    : text.split("\n").some(line => /^ +✓ +\d+ \[\w+\] › \S+:\d+:\d+ › (.+?)(?: \([\d.]+(?:ms|s|m)\))?$/.exec(line)?.[1] === name);
  return passed > 0 && isIn ? undefined : { why: "This computer did not play the test." };
}

const root = fileURLToPath(new URL("../", import.meta.url));
class Ends extends Error {}
const LOG = join(process.env.RUNNER_TEMP ?? "", "repeat.log");
/** Behind a failure that names no test, for the last step. */
const FAILED = "REPEAT FAILED";
/** Runs a command here, shows what it says and keeps it for the last step. */
function run([command, ...args], more = {}) {
  console.log(`\n== ${[command, ...args].join(" ")}`);
  const env = { ...outside(process.env), ORCHARD_HOST_IS_BUILT: "1", ...more };
  // No test may have what the job was asked, nor words such as CI, which change what tools do.
  for (const name of ["COMMIT", "TEST", "HOW"]) delete env[name];
  const from = performance.now(), shell = spawnSync("bash", ["-o", "pipefail", "-c", 'log=$1; shift; "$@" 2>&1 | tee -a "$log"', "bash", LOG, command, ...args], { env, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8", maxBuffer: 1 << 28 });
  process.stdout.write(shell.stdout ?? "");
  return { code: shell.status ?? 1, said: shell.stdout ?? "", seconds: (performance.now() - from) / 1000 };
}
function round(play, what, more) {
  const { code, said, seconds } = run(play, more), wrong = wrongWith({ code, said, what });
  if (wrong?.hasFailed) appendFileSync(LOG, `\n${FAILED}\n`);
  if (wrong) throw new Ends(wrong.why);
  return seconds;
}
const asked = () => ({ key: process.env.TEST, how: process.env.HOW, commit: process.env.COMMIT });
const packagesOf = ({ kind }) => kind === "rust" ? JSON.parse(execFileSync("cargo", ["metadata", "--format-version=1", "--locked", "--no-deps"], { encoding: "utf8", env: outside(process.env), maxBuffer: 1 << 28 })).packages : [];
const PAGE_IS_BUILT = { ORCHARD_PAGE_IS_BUILT: "1" };

/** Builds, and plays the whole file once. That says whether 20 rounds of it are too long, for both ways to repeat. */
function measure() {
  const { key, how } = asked(), what = readKey(key, WHOLE), { before, play: [play] } = roundOf(what, packagesOf(what));
  for (const one of [...before, ...(what.kind === "rust" ? [] : [["pnpm", "--dir", "web", "built"]])]) if (run(one).code !== 0) throw new Ends("It could not be built, so nothing was repeated.");
  const seconds = round(play, what, PAGE_IS_BUILT), took = `One round of the whole file took ${Math.round(seconds)} seconds`;
  if (how === WHOLE && seconds > MOST) throw new Ends(`${took}, and more than ${MOST} are too long. Repeat only the test, with --alone.`);
  if (how === ALONE && seconds <= MOST) throw new Ends(`${took}, so the whole file has to be repeated and not the test alone. Leave out --alone.`);
  console.log(`\n${took}.`);
}
function play() {
  const { key, how } = asked(), what = readKey(key, how), { play: [play] } = roundOf(what, packagesOf(what));
  for (let at = 1; at <= TIMES; at++) {
    round(play, what, PAGE_IS_BUILT);
    console.log(`\nPassed ${at} of ${TIMES}.`);
  }
}
/** Also runs if somebody stopped the others, who may have seen a failure before GitHub did. */
function say() {
  const said = existsSync(LOG) ? plain(readFileSync(LOG, "utf8")) : "";
  if (hasFailed(said) || said.includes(`\n${FAILED}\n`)) throw new Ends(`It failed.\n${whyFailed(said).text}`);
  console.log("Nothing failed that it played.");
}

function start([commit, key, flag, ...more]) {
  const how = flag === "--alone" ? ALONE : WHOLE;
  if (!/^[0-9a-f]{40}$/.test(commit ?? "") || more.length > 0 || flag !== undefined && flag !== "--alone") throw new Ends('Usage: node scripts/repeat-at-rest.mjs <the whole ID of a commit of main> "<file> › <test>" [--alone]');
  readKey(key, how);
  const { html_url: page } = JSON.parse(execFileSync("gh", ["api", "--method", "POST", "repos/{owner}/{repo}/actions/workflows/repeat.yml/dispatches", "-f", `ref=${TRUNK}`, "-F", "return_run_details=true",
    "-f", `inputs[commit]=${commit}`, "-f", `inputs[test]=${key}`, "-f", `inputs[how]=${how}`], { cwd: root, encoding: "utf8", timeout: 60_000 }));
  console.log(`${titleOf({ commit, how, key })}\n${page}\nOne failure closes merging until its repair is in. Afterwards: node scripts/merge.mjs status`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [step] = process.argv.slice(2), its = { "--measure": measure, "--play": play, "--say": say }[step];
  // What a test says could look like an order to the runner. Until it hears this word, it takes none.
  const word = crypto.randomUUID();
  if (its) console.log(`::stop-commands::${word}`);
  try {
    if (its) its();
    else start(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Ends ? error.message : error.stderr?.trim() || error.message);
    process.exitCode = 1;
  }
  if (its) console.log(`\n::${word}::`);
}
