// Tries single tests of a commit on one of GitHub's own computers, where it needs no place on yours. IT IS NO CHECK, whatever it says:
// it writes nothing at the commit, and only the label `check` can let a change merge.
//
//   node scripts/try.mjs journeys/answer-once.rs                          a program of tests in Rust, by its first file
//   node scripts/try.mjs "journeys/one-tap.rs it_works" --times 5         one test in it, or with module::* all of a module
//   node scripts/try.mjs web/tests/browser/ask.spec.ts --project phone    a file of the page's tests, or in web/tests/host against a real Host
//   node scripts/try.mjs "scripts/merge.test.mjs nothing merges that"     the tests of a script, here those with these words in their name
//
// Several of one kind stand one after the other. --times plays each up to 20 times. --commit takes another commit than the last one here.
// The commit has to be at GitHub, and what nobody committed is not in it. A push to a branch without a pull request starts no check.
//
// Start it in the background and go on. It waits for a place, starts the try, waits for its end and then says in a few lines what failed.
// It ends with 0 if nothing failed, 1 if something did, 2 if it was asked for something wrong and 3 without a result, also if only one of
// several names fits no test. At most four run at once for everybody, and none begins or goes on where a check needs the computer.
// docs/decisions/005-join.md has the reasons.
//
//   node scripts/try.mjs "journeys/one-tap.rs it_works" --times 20 --first 261     ONLY IF ALL MERGING WAITS FOR IT, with the issue or pull request for which
//
// That one begins at once, before the tries that wait and also where a check then has to wait. No check stops it, and one at a time goes first.
//
//   node scripts/try.mjs --waits    how many tries of this computer had to wait for checks, and how long
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { logOf, plain } from "./github/logs.mjs";
import { outside } from "./lane.mjs";
import { TRUNK } from "./trunk.mjs";
import { count, failedTests, last, whyFailed } from "./what-ran.mjs";

const NO_CHECK = "This is no check and counts for no merge.";
class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };

/** What may be tried: the kinds, with how a file of each looks, and the names of the tests in it. */
const KINDS = {
  rust: [/^(journeys\/[\w-]+|crates\/[\w-]+\/(src|tests)(\/[\w-]+)+)\.rs$/, /^\w+(::\w+)*(::\*)?$/],
  page: [/^web\/tests\/browser\/[\w-]+\.spec\.ts$/],
  host: [/^web\/tests\/host\/[\w-]+\.spec\.ts$/],
  script: [/^scripts\/(github\/)?[\w-]+\.test\.mjs$/],
};
/** The words of a name in a page's or a script's test. pnpm hands them to a shell, in quotes, so whoever allows more here has to try that too. */
const WORDS = /^[\p{L}\p{N}][\p{L}\p{N} _,.:;'’()›#=/+%?!-]{0,199}$/u;
/** The screens of the page's tests. */
export const PROJECTS = ["desktop", "phone"];
const MOST_FILES = 20, MOST_TIMES = 20;

/** Reads what somebody asks for, on their own computer and once more where it runs, because anybody who may write can send anything there. */
export function readWhat({ tests, times = 1, project, ...others }) {
  if (Object.keys(others).length > 0 || !Array.isArray(tests) || tests.length < 1 || tests.length > MOST_FILES) refuse(`Name 1 to ${MOST_FILES} files or tests.`);
  if (!Number.isInteger(times) || times < 1 || times > MOST_TIMES) refuse(`--times is a number from 1 to ${MOST_TIMES}.`);
  const all = tests.map((one) => {
    if (typeof one !== "string") refuse("A test is a text.");
    const [, file, name] = /^(\S+)(?: (.+))?$/.exec(one) ?? [], kind = Object.keys(KINDS).find(kind => KINDS[kind][0].test(file ?? ""));
    if (!kind) refuse(`${JSON.stringify(one)} is no file of tests that can be tried. The top of scripts/try.mjs shows which can.`);
    if (name !== undefined && !(KINDS[kind][1] ?? WORDS).test(name)) refuse(`${JSON.stringify(name)} is no name of a test that can be sent. For a page or a script a few plain words of it are enough.`);
    return { kind, file, name };
  });
  const [{ kind }] = all;
  if (all.some(one => one.kind !== kind)) refuse("One try has only tests of one kind: Rust, pages, pages against a real Host, or scripts.");
  if (project !== undefined && (!PROJECTS.includes(project) || !["page", "host"].includes(kind))) refuse(`--project is ${PROJECTS.join(" or ")}, and only for tests of a page.`);
  return { kind, tests: all, times, project };
}

const inPattern = (text) => text.replaceAll(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
/** The commands of a try, each as a list and never as one text for a shell. `packages` is what Cargo says of the workspace. */
export function commandsOf({ kind, tests, times, project }, packages = []) {
  const files = [...new Set(tests.map(one => one.file))], names = tests.map(one => one.name).filter(Boolean), node = process.execPath;
  // A file that stands there without a name is meant whole.
  const isPart = tests.every(one => one.name);
  if (kind === "script") return { install: [], build: [], play: files.flatMap((file) => {
    const its = tests.filter(one => one.file === file);
    return Array(times).fill([node, "--test", "--test-reporter=tap", ...(its.every(one => one.name) ? its.map(one => `--test-name-pattern=${inPattern(one.name)}`) : []), file]);
  }) };
  if (kind === "rust") {
    const which = files.map((file) => {
      const found = packages.flatMap(({ name, targets }) => targets.map(target => ({ crate: name, ...target }))).find(one => one.src_path.endsWith(`/${file}`) && ["lib", "bin", "test"].includes(one.kind[0]));
      return found ?? refuse(`Cargo has no program of tests that begins with ${file}. For a module name the first file and the module, such as "crates/core/src/lib.rs wait::*".`);
    });
    const chosen = [...new Set(which.flatMap(one => ["-p " + one.crate, { lib: "--lib", bin: "--bin " + one.name, test: "--test " + one.name }[one.kind[0]]]))].flatMap(one => one.split(" "));
    return { install: [], build: [["cargo", "test", "--no-run", "--locked", ...chosen, "--all-features"]],
      play: [[node, "scripts/rust-tests.mjs", "--limit", "600", "--times", String(times), ...tests.flatMap(one => ["--only", one.name ? `${one.file} ${one.name}` : one.file]), "--", ...chosen, "--all-features"]] };
  }
  return { install: [["pnpm", "--dir", "web", "install", "--frozen-lockfile"]], build: kind === "host" ? [["cargo", "build", "--locked", "-p", "orchard-host", "--bins", "--examples"]] : [],
    play: [["pnpm", "--dir", "web", kind === "host" ? "test:host" : "test:browser", ...files.map(file => file.slice("web/".length)), ...(isPart ? [`--grep=${names.map(inPattern).join("|")}`] : []), ...(project ? [`--project=${project}`] : []), `--repeat-each=${times}`, "--reporter=list"]] };
}

/**
 * What was asked for and met no test, by what each command said. Node counts a file of which no name fits as one test that
 * passed, and nobody else says that one name of several is wrong.
 */
export function unmetOf({ kind, tests }, outputs) {
  const said = outputs.map(one => one.text).join("\n").replaceAll(/\x1b\[[\d;]*m/g, "");
  if (kind === "rust") return [...new Set([...said.matchAll(/^Not tried: (.+) (?:is|has) no test that runs on this computer by itself\.$/gm)].map(([, name]) => name))];
  const met = kind === "script" ? ({ file, name = "" }) => outputs.some(one => one.command.at(-1) === file && namesIn(one.text).some(its => !its.endsWith(file) && its.includes(name)))
    : ({ file, name = "" }) => [...said.matchAll(/^ +\S+ +\d+ (.*?(\S+\.spec\.ts):\d+:\d+ › .+)$/gm)].some(([, line, its]) => `/${file}`.endsWith(`/${its}`) && line.replaceAll(" › ", " ").toLowerCase().includes(name.toLowerCase()));
  return [...new Set(tests.filter(one => !met(one)).map(({ file, name }) => name ? `${file} ${name}` : file))];
}
const namesIn = text => [...text.matchAll(/^ *(?:not )?ok \d+ - (.+?)(?: # (?:SKIP|TODO)\b.*)?$/gm)].map(([, name]) => name.replaceAll(/\\([#\\])/g, "$1"));

const TRIED = "TRIED ";
/** On GitHub's computer: plays it and says in its last line how that ended. */
async function play() {
  const what = readWhat(JSON.parse(process.env.WHAT)), env = { ...outside(process.env), ORCHARD_HOST_IS_BUILT: "1" };
  // No test may have the job's token, nor words such as CI, which change what tools do.
  delete env.WHAT; delete env.COMMIT;
  const packages = what.kind === "rust" ? JSON.parse(execFileSync("cargo", ["metadata", "--format-version=1", "--locked", "--no-deps"], { encoding: "utf8", env, maxBuffer: 1 << 28 })).packages : [];
  const stages = Object.entries(commandsOf(what, packages)), took = {};
  // What a test says could look like an order to the runner. Until it hears this word, it takes none.
  const word = crypto.randomUUID();
  console.log(`::stop-commands::${word}`);
  let ended = { is: "tried" };
  for (const [stage, commands] of stages) {
    const from = performance.now(), said = [], outputs = [];
    let code = 0;
    for (const [command, ...args] of commands) {
      const before = said.length;
      console.log(`\n== ${[command, ...args].join(" ")}`);
      code = await new Promise((done) => {
        const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
        for (const [out, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) out.on("data", (part) => { said.push(part); to.write(part); });
        child.on("error", error => done(error.message));
        child.on("close", (code, signal) => done(code ?? signal));
      }) || code;
      outputs.push({ command: [command, ...args], text: Buffer.concat(said.slice(before)).toString() });
      if (stage !== "play" && code !== 0) break;
    }
    took[stage] = Math.round((performance.now() - from) / 1000);
    const text = Buffer.concat(said).toString();
    if (stage === "play") {
      const { passed, failed, skipped } = count(text), names = [...new Set(failedTests(text))], unmet = unmetOf(what, outputs);
      const notTried = [...new Set(text.match(/^Not tried: .+$/gm))].filter(line => !unmet.some(one => line.startsWith(`Not tried: ${one} `)));
      const isNothing = passed + failed === 0 && /^Error: No tests found/m.test(text), empty = what.kind === "script" ? outputs.filter(one => namesIn(one.text).every(name => name.endsWith(one.command.at(-1)))).length : 0;
      ended = { is: "tried", passed: Math.max(0, passed - empty), failed, skipped, unmet, isNothing, code, tests: names.slice(0, 20), more: Math.max(0, names.length - 20), notTried: notTried.slice(0, 5), why: code === 0 ? "" : whyFailed(text).text.slice(0, 2500) };
    } else if (code !== 0) {
      ended = { is: stage, why: whyFailed(text).text.slice(0, 2500) };
      break;
    }
  }
  // Before the word, because the words of a test in it can be an order too.
  console.log(`\n${TRIED}${JSON.stringify({ ...ended, took })}\n::${word}::`);
}

/** What a log of GitHub says of how a try ended, by its last such line. */
export const endOf = (log) => {
  // Not by a pattern, for which a line also ends at U+2028. That can stand in what a test said, and then an earlier line would count that a test printed.
  const line = log.split("\n").map(one => one.replace(/\r$/, "").replace(/^\S+Z /, "")).findLast(one => one.startsWith(`${TRIED}{`) && one.endsWith("}"));
  return line && JSON.parse(line.slice(TRIED.length));
};
const sayTime = seconds => seconds < 100 ? `${Math.round(seconds)} s` : `${(seconds / 60).toFixed(1)} min`;
/** The few lines that somebody reads, and what the script ends with. None of them may sound like a check that passed. */
export function sayEnd(end, commit) {
  const at = `at ${commit.slice(0, 7)} on a computer of GitHub`;
  if (!end) return { code: 3, text: `NO RESULT ${at}.` };
  if (end.is === "install") return { code: 3, text: `NO RESULT ${at}: the packages of the page did not arrive.\n${end.why}` };
  if (end.is === "build") return { code: 1, text: `DOES NOT BUILD ${at}.\n${end.why}` };
  const { passed, failed, skipped, unmet = [], isNothing, code, tests, more, notTried, why } = end, all = passed + failed;
  const left = `${unmet.length > 0 ? `\nNo test ran for these. Are the names right, and does this computer run them?\n${unmet.map(one => `  ${one}`).join("\n")}` : ""}${notTried.length > 0 ? `\n${notTried.join("\n")}` : ""}`;
  if (failed > 0 || code !== 0 && !(isNothing && all === 0)) return { code: 1, text: `FAILED ${at}: ${failed} of ${all}${tests.length > 0 ? `\n${tests.map(one => `  ${one}`).join("\n")}${more > 0 ? `\n  and ${more} more` : ""}` : `, and it ended with ${code}`}${left}\n\n${why}` };
  if (all === 0) return { code: 3, text: `NO RESULT ${at}: no test ran${skipped > 0 ? `, and ${skipped} were skipped` : ""}.${left}` };
  if (unmet.length > 0) return { code: 3, text: `NO RESULT for all that was asked ${at}: of ${all} others nothing failed. ${NO_CHECK}${left}` };
  return { code: 0, text: `Nothing failed ${at}: ${all} tried${skipped > 0 ? `, ${skipped} skipped` : ""}. ${NO_CHECK}${left}` };
}

// The first is GitHub's number for everybody, the second how many a check had at once at most on 2026-12-28.
export const PLACES = 20, OF_A_CHECK = 11, MOST = 4;
/** After so many minutes GitHub cuts a try, as try.yml says. */
export const LIMIT = 20;
const isOf = name => run => run.path === `.github/workflows/${name}.yml` && run.status !== "completed";
/** How many computers a check may still want. Which parts come after its build shows only once they are there. One without a build lists it as skipped. */
export function wants(all) {
  const jobs = all.filter(one => one.conclusion !== "skipped"), parts = jobs.filter(one => !["Plan", "Build", "Result"].includes(one.name)), build = jobs.find(one => one.name === "Build");
  const isKnown = parts.some(one => /^(rust|host)/.test(one.name)) || !build && parts.length > 0;
  return isKnown ? jobs.filter(one => one.status !== "completed").length : OF_A_CHECK;
}
const placeOf = run => /in place ([1-4])$/.exec(run.display_title)?.[1];
/** For which issue or pull request a try goes first, as try.yml names it. */
const firstFor = run => isOf("try")(run) && /^Try that goes first for (#\d+), /.exec(run.display_title)?.[1];
/** What all merging waits for: a try that goes first, and the repeats of a guarding test. */
const isUrgent = run => Boolean(firstFor(run)) || isOf("repeat")(run);
/** A run that is "pending" waits for the one before it in its place, and this one for a computer. */
const isUrgentShort = (runs, now) => runs.some(run => isUrgent(run) && run.status === "queued" && now - Date.parse(run.created_at) > 20_000);
const isPlaying = job => job.status === "in_progress";
/** Whether a job of a check waits for a computer, longer than each one does at first. */
const isShort = (checks, now) => checks.flat().some(job => job.status === "queued" && now - Date.parse(job.created_at) > 20_000);
const freeOf = tries => ["1", "2", "3", "4"].find(one => !tries.map(placeOf).includes(one));
/** Which place one that goes first takes, whatever the checks want. If none is free, `goes` has the tries that have to leave theirs. */
export function firstPlace(runs) {
  const tries = runs.filter(isOf("try")), other = tries.find(firstFor);
  if (other) return { by: "first", why: `a try for ${firstFor(other)} goes first already` };
  const place = freeOf(tries) ?? placeOf(tries.toSorted((a, b) => b.id - a.id)[0]);
  return { place, goes: tries.filter(one => placeOf(one) === place) };
}
/** Which place a new try may take, or why there is none. `checks` has the jobs of each check that runs, and `ofMain` how many computers a whole run of `main` has. */
export function freePlace(runs, checks, ofMain = 0, now = Date.now()) {
  if (isShort(checks, now)) return { by: "checks", isFull: true, why: "a job of a check waits for a computer" };
  if (isUrgentShort(runs, now)) return { by: "checks", isFull: true, why: "something that all merging waits for has no computer yet" };
  const tries = runs.filter(isOf("try")), place = freeOf(tries), playing = tries.length + runs.filter(isOf("repeat")).length;
  if (tries.length >= MOST || !place) return { by: "tries", why: `all ${MOST} places for tries are taken` };
  const need = checks.reduce((sum, jobs) => sum + wants(jobs), ofMain);
  return need + playing < PLACES ? { place } : { by: "checks", isFull: checks.flat().filter(isPlaying).length + ofMain + playing >= PLACES, why: `${checks.length} check${checks.length === 1 ? "" : "s"}${ofMain > 0 ? ` and a whole run of ${TRUNK}` : ""} may want ${need} of GitHub's ${PLACES} computers` };
}
/** The youngest try, if it has to make room because a job of a check waits, or something that all merging waits for. After one that just went, that job needs a moment to take its place. */
export function makesRoom(runs, checks, ofMain = 0, now = Date.now()) {
  // Beside a single one there is room for all tries, so that one waits for something else.
  if (!isUrgentShort(runs, now) && (checks.length + (ofMain > 0 ? 1 : 0) < 2 || !isShort(checks, now))) return undefined;
  if (runs.some(run => run.path === ".github/workflows/try.yml" && run.conclusion === "cancelled" && now - Date.parse(run.updated_at) < 60_000)) return undefined;
  return runs.filter(run => isOf("try")(run) && !firstFor(run)).toSorted((a, b) => b.id - a.id)[0]?.id;
}

const root = fileURLToPath(new URL("../", import.meta.url)), cache = join(homedir(), ".cache/orchard/tries");
const ask = (command, args) => execFileSync(command, args, { cwd: root, encoding: "utf8", timeout: 60_000, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
/** GitHub does not always answer, and one bad answer in 20 minutes must not lose a try. */
async function answered(question, isLog = false) {
  for (let left = 4, minutes = LIMIT; ;) {
    try {
      return question();
    } catch (error) {
      const said = error.stderr ?? "";
      // All agents share one number of questions in an hour.
      if (/rate limit/i.test(said) && minutes-- > 0) {
        await pause(60_000);
        continue;
      }
      // A log comes a moment after its job has ended.
      if (left-- === 0 || /HTTP 4(0[014]|22)/.test(said) && !isLog) throw error;
      await pause(10_000);
    }
  }
}
async function api(...args) {
  const text = await answered(() => ask("gh", ["api", ...args]));
  return text.trim() === "" ? undefined : JSON.parse(text);
}
const A = "repos/{owner}/{repo}/actions";
const EVERY = 30_000;
/**
 * Who runs now, and with `isWhole` the jobs of the checks too, which costs one more question for each.
 * `isTight` says whether somebody may have stopped a try to make room. A branch that is older than the rule about
 * `main` here does that for a second run of it that only waits, and stops the tries of everybody.
 */
async function look(isRunning, isWhole = true) {
  // The whole of `main` holds its own jobs back, so one that is "queued" lacks no computer. One that is "pending" waits for the run before it.
  const isMain = run => run.event === "push", isHeld = run => run.status === "pending";
  const { workflow_runs: runs } = await api(`${A}/runs?per_page=100&exclude_pull_requests=true`), open = runs.filter(isOf("github")), its = open.filter(run => !(isMain(run) && isHeld(run)));
  // One check alone leaves room for all tries, so only a second one needs a look at its jobs.
  const all = !isWhole || isRunning && its.length < 2 ? [] : await Promise.all(its.map(async run => ({ run, jobs: isHeld(run) ? [] : (await api(`${A}/runs/${run.id}/jobs?per_page=100`)).jobs })));
  return { runs, checks: all.filter(({ run }) => !isMain(run)).map(one => one.jobs), ofMain: all.filter(({ run }) => isMain(run)).flatMap(one => one.jobs).filter(isPlaying).length, isTight: open.length > 1 };
}

const DOOR = join(cache, "door"), FIRST_DOOR = join(cache, "door-first"), WAITS = join(cache, "waits.jsonl");
/**
 * Puts down what kept a try waiting, for whoever decides whether there are enough computers. `is` is "asks", "put off" once checks may want
 * all computers, "full" once they really had none left, "made room" for one, or "began" after so many seconds. So one that was killed while it waited is counted too.
 */
const note = (is, more = {}) => appendFileSync(WAITS, `${JSON.stringify({ at: Date.now(), of: process.pid, is, ...more })}\n`);
const putDown = new Set();
function putOff(isFull) {
  for (const is of isFull ? ["put off", "full"] : ["put off"]) {
    if (!putDown.has(is)) note(is);
    putDown.add(is);
  }
}
/** What the notes of a computer say together. A number of a process comes again some day, so each "asks" begins a new try. */
export function sayWaits(notes) {
  const tries = [], firsts = [], open = new Map();
  for (const { of, is, seconds, first } of notes) {
    if (is === "asks") (first ? firsts : tries).push(open.set(of, { made: 0 }).get(of));
    const one = open.get(of);
    // Somebody can take the file away while a try waits.
    if (!one) continue;
    if (is === "full") one.isFull = true;
    if (is === "put off") one.isPutOff = true;
    if (is === "made room") one.made++;
    // It begins again after it made room, and waited for that too.
    if (is === "began") one.seconds = (one.seconds ?? 0) + seconds;
  }
  if (tries.length + firsts.length === 0) return "Nobody tried anything on this computer yet.";
  const off = tries.filter(one => one.isPutOff), took = off.map(one => one.seconds).filter(one => one !== undefined).toSorted((a, b) => a - b), room = tries.filter(one => one.made > 0).length;
  return `Of ${tries.length} tries since ${new Date(notes[0].at).toISOString().slice(0, 16).replace("T", " ")} UTC, ${off.length} were put off because running checks may have wanted all ${PLACES} computers of GitHub, ${off.filter(one => one.isFull).length} of them while there was really none left`
    + `${took.length > 0 ? `. Those that began waited ${sayTime(took[Math.floor((took.length - 1) / 2)])} in the middle and ${sayTime(took.at(-1))} at most, all their waits together` : ""}. ${off.length - took.length} of them never began or still wait. ${room} had to make room for a check, or for one that goes first, after they began.`
    + (firsts.length > 0 ? ` ${firsts.length} more went first, and waited ${sayTime(Math.max(0, ...firsts.map(one => one.seconds ?? 0)))} at most.` : "");
}

/** Only one of a computer asks GitHub for a place, because all of them share the same number of questions in an hour. */
async function door(DOOR) {
  for (;;) {
    try {
      const at = openSync(DOOR, "wx");
      writeFileSync(at, String(process.pid));
      closeSync(at);
      return () => { if (readOr(DOOR).split(" ")[0] === String(process.pid)) rmSync(DOOR, { force: true }); };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const [pid, by] = readOr(DOOR).split(" ");
    // Whoever asks writes there at each look. A number can belong to another program by now, or never have come.
    if (Number(pid) > 0 && !isAlive(Number(pid)) || Date.now() - lastWritten(DOOR) > 5 * 60_000) rmSync(DOOR, { force: true });
    // Whoever stands behind one that waits for checks waits for them too.
    else if (["checks", "full"].includes(by)) putOff(by === "full");
    await pause(3000);
  }
}
const readOr = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};
const lastWritten = file => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Date.now();
function isAlive(pid) {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return error.code === "EPERM";
  }
}

let started, leaves;
/** Not for long, because somebody can wait for this script to end. */
async function stop(id) {
  for (let left = 3; left > 0; left--) {
    try {
      return ask("gh", ["api", "--method", "POST", `${A}/runs/${id}/cancel`]);
    } catch {
      await pause(2000);
    }
  }
}
async function start(commit, what, first) {
  const from = Date.now(), ownDoor = first ? FIRST_DOOR : DOOR;
  leaves = await door(ownDoor);
  try {
    for (let told; ;) {
      const { runs, checks, ofMain } = await look(false, !first), { place, why, by, isFull, goes = [] } = first ? firstPlace(runs) : freePlace(runs, checks, ofMain), inTheWay = makesRoom(runs, checks, ofMain);
      if (inTheWay) await stop(inTheWay);
      if (place) {
        const { workflow_run_id: id } = await api("--method", "POST", `${A}/workflows/try.yml/dispatches`, "-f", `ref=${TRUNK}`, "-F", "return_run_details=true", "-f", `inputs[commit]=${commit}`, "-f", `inputs[what]=${JSON.stringify(what)}`, "-f", `inputs[place]=${place}`, ...(first ? ["-f", `inputs[first]=${first}`] : []));
        started = id;
        // Whoever looks next has to see it.
        let now = [];
        while (!now.some(run => run.id === id)) {
          if (now.length > 0) await pause(2000);
          now = (await api(`${A}/runs?per_page=100&exclude_pull_requests=true`)).workflow_runs;
        }
        // On another computer somebody can have asked in the same moment.
        if (first && now.some(run => firstFor(run) && run.id < id)) {
          await stop(id);
          started = undefined;
          await pause(EVERY);
          continue;
        }
        note("began", { seconds: Math.round((Date.now() - from) / 1000) });
        // Only now, so that their own scripts see for whom they went. Until they have gone it waits behind them, because a place is a group of GitHub.
        for (const one of goes) {
          console.log(`Place ${place} is needed, so the try ${one.id} ends. It starts again by itself.`);
          await stop(one.id);
        }
        return id;
      }
      if (by === "checks") putOff(isFull);
      writeFileSync(ownDoor, `${process.pid} ${isFull ? "full" : by}`);
      if (why !== told) console.log(`Waits: ${told = why}.`);
      await pause(EVERY);
    }
  } finally {
    leaves();
  }
}

/**
 * Waits for its end. `undefined` if it lost its place: to a check, or to another try before it began. Whichever script sees first that
 * a check needs a computer stops the youngest try, because the own script of that one can be gone.
 */
async function wait(id) {
  let wasTight = false;
  for (let at = 0; ; at++) {
    await pause(EVERY);
    const { runs, checks, ofMain, isTight } = await look(true, at % 2 === 0), mine = runs.find(run => run.id === id) ?? await api(`${A}/runs/${id}`);
    wasTight ||= isTight || runs.some(run => run.id !== id && isUrgent(run) || run.id > id && /^Try that goes first /.test(run.display_title));
    if (mine.status === "completed") {
      if (mine.conclusion !== "cancelled") return mine;
      const { jobs: [job] } = await api(`${A}/runs/${id}/jobs`), hasBegun = job?.steps?.length > 0;
      // GitHub calls it cancelled too if it cut one at its limit, or somebody did by hand.
      if (hasBegun && (!wasTight || Date.parse(job.completed_at) - Date.parse(job.started_at) > (LIMIT - 1) * 60_000)) return mine;
      if (hasBegun) note("made room");
      return started = undefined;
    }
    const youngest = makesRoom(runs, checks, ofMain);
    if (youngest) await stop(youngest);
  }
}

async function main() {
  const { values: flags, positionals: tests } = parseArgs({ allowPositionals: true, options: { play: { type: "boolean" }, times: { type: "string" }, project: { type: "string" }, commit: { type: "string" }, waits: { type: "boolean" }, first: { type: "string" } } });
  if (flags.play) return play();
  if (flags.waits) return console.log(sayWaits(readOr(WAITS).split("\n").filter(Boolean).map(line => JSON.parse(line))));
  const what = { tests, ...(flags.times !== undefined && { times: Number(flags.times) }), ...(flags.project !== undefined && { project: flags.project }) }, { tests: its } = readWhat(what);
  const commit = ask("git", ["rev-parse", "--verify", `${flags.commit ?? "HEAD"}^{commit}`]).trim(), began = Date.now();
  for (const { file } of its) {
    try {
      ask("git", ["cat-file", "-e", `${commit}:${file}`]);
    } catch {
      refuse(`${file} is not in ${commit.slice(0, 7)}.`);
    }
  }
  await api(`repos/{owner}/{repo}/git/commits/${commit}`, "--silent").catch((error) => {
    if (!/HTTP 4(04|22)/.test(error.stderr ?? "")) throw error;
    refuse(`GitHub does not have ${commit.slice(0, 7)}. Push it first. A branch without a pull request gets no check by that.`);
  });
  const { first } = flags;
  if (first !== undefined && (!/^[1-9]\d{0,6}$/.test(first) || (await api(`repos/{owner}/{repo}/issues/${first}`)).state !== "open")) refuse("--first takes the number of the open issue or pull request for which all merging waits.");
  const open = ask("git", ["status", "--porcelain"]).trim();
  if (open && !flags.commit) console.log("What nobody committed here is not in it.");
  mkdirSync(cache, { recursive: true });
  note("asks", first ? { first: true } : {});
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, async () => {
    leaves?.();
    if (started) await stop(started);
    process.exit(3);
  });

  let run;
  for (let left = 3; !run; left--) {
    if (left === 0) return end(3, "NO RESULT: three times something else needed the computer.");
    const id = await start(commit, what, first);
    console.log(`Tries ${commit.slice(0, 7)}: https://github.com/${(await api(`${A}/runs/${id}`)).repository.full_name}/actions/runs/${id}`);
    run = await wait(id);
    if (!run) console.log("It lost its place, most likely to a check or to one that goes first, and waits for one again.");
  }
  const { jobs: [job] } = await api(`${A}/runs/${run.id}/jobs`), log = await answered(() => logOf(words => ask("gh", words), job.id), true), file = join(cache, `${run.id}.log`);
  writeFileSync(file, log);
  // The last line of one that was cut can be the words of a test.
  const ended = job.conclusion === "success" ? endOf(log) : undefined, { code, text } = sayEnd(ended, commit), seconds = (one, other) => (Date.parse(other) - Date.parse(one)) / 1000;
  const wrong = code === 3 && job.conclusion !== "success" ? `\n${job.steps.find(step => !["success", "skipped"].includes(step.conclusion))?.name ?? "It"} ended with "${job.conclusion}".\n${last(log.replaceAll(/^\S+Z /gm, ""), 10)}` : "";
  const took = Object.entries(ended?.took ?? {}).filter(([, one]) => one > 0).map(([name, one]) => `${name} ${sayTime(one)}`);
  end(code, `${text}${wrong}\n\nIn ${sayTime((Date.now() - began) / 1000)}, of which waiting ${sayTime(seconds(new Date(began), job.started_at))}, tools ${sayTime(job.steps.filter(step => step.name !== "Try").reduce((sum, step) => sum + (seconds(step.started_at, step.completed_at) || 0), 0))}${took.map(one => `, ${one}`).join("")}. All of it: ${file}`);
}
function end(code, text) {
  // The words of a try come out of JSON, where the log had such characters only by their number.
  console.log(plain(text));
  process.exitCode = code;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    if (error instanceof Refused || error.code?.startsWith?.("ERR_PARSE_ARGS")) end(2, error.message);
    // On GitHub's computer the job itself fails then. Here nobody may take it for a test that failed.
    else if (process.argv.includes("--play")) throw error;
    else {
      if (started) await stop(started);
      end(3, `NO RESULT, because this script could not go on: ${error.stderr?.trim() || error.stack}`);
    }
  }
}
