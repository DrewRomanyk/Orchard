// Runs a check in several jobs on GitHub's own computers and joins what they say, for .github/workflows/github.yml:
//
//   node scripts/github/parts.mjs plan          says which parts this change needs
//   node scripts/github/parts.mjs run <part>    runs one of them, such as rust:2/5
//   node scripts/github/parts.mjs pack          puts what Cargo built into one file, for the parts that only run it
//   node scripts/github/parts.mjs unpack
//   node scripts/github/parts.mjs join          the result of all, written to the commit as the status `Linux`, or for all of `main` as one of WHOLES in what-ran.mjs
//   node scripts/github/parts.mjs wait          before all of `main` begins: waits while a check of a pull request finds no computer
//   node scripts/github/parts.mjs others        before a plan: whether another check waits for a computer, so that this one takes fewer
//   node scripts/github/parts.mjs chance        leaves what failed by chance on `main` for merge.mjs
//
// Only `join` may say that a check passed. It goes by the plan: a part that is missing, was cut or ran another commit is no
// pass, and neither is a test that no part ran. docs/decisions/005-join.md says why.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { join as path } from "node:path";
import { fileURLToPath } from "node:url";
import { CHANCE } from "../chance-issues.mjs";
import { verdict } from "../chance.mjs";
import { isDivided, kindOf, readPart, sayPart } from "../divide.mjs";
import { say as sayKept, take } from "../failed-pages.mjs";
import { outside } from "../lane.mjs";
import { DIVIDED_FOR, OF_A_MATRIX, PLACES } from "../places.mjs";
import { AREAS, guardsOfAreas } from "../strict.mjs";
import { ORIGINS } from "../trunk.mjs";
import { AT_GITHUB, hidden, ONLY_BY_CHANCE, saysNoTest, TEST, testsIn, UNDER_LOAD } from "../what-ran.mjs";
import { choose, judge } from "./checks.mjs";
import { envUnderLoad, LOAD, makeLoad } from "./load.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
/** Seconds of tests that one job takes, so that a small change starts few of them. places.mjs says how many a kind may have at most. */
export const SECONDS = { rust: 1500, host: 1000, pages: 700 };

/**
 * The parts that a plan of check.mjs needs, those behind the build by themselves. `isMain` says whether it is for all of `main`, and
 * `othersWait` whether another check had no computer when this one was planned. The pages get what Rust and the tests with a real Host leave.
 */
export function partsOf({ steps, othersWait = false, isMain = false }) {
  const most = DIVIDED_FOR[isMain ? "main" : "check"];
  const kinds = Map.groupBy(steps, one => one.kind);
  const partsFor = (kind, limit) => (kinds.get(kind) ?? []).some(one => isDivided(one.name)) ? Math.min(limit, Math.max(1, Math.ceil(kinds.get(kind).reduce((sum, one) => sum + one.seconds, 0) / SECONDS[kind]))) : 1;
  const [rust, host] = ["rust", "host"].map(kind => kinds.has(kind) ? partsFor(kind, most[kind]) : 0), forPages = Math.min(othersWait ? most.whileOthersWait : most.pages, most.all - rust - host);
  const all = [...kinds].flatMap(([kind, its]) => {
    const of = kind in SECONDS ? partsFor(kind, kind === "pages" ? forPages : most[kind]) : 1;
    // The page alone is no reason for a build: whoever needs it builds it, see check.mjs.
    if (kind === "build" && its.every(one => one.name === "Web: build the page")) return [];
    return Array.from({ length: of }, (_, at) => ({ kind, at: at + 1, of }));
  });
  const names = some => some.map(sayPart);
  // For all of `main` not every part gets a computer at once, and the longest must not begin last.
  const behind = ["host", "rust", "service"].flatMap(kind => all.filter(one => one.kind === kind)), others = all.filter(one => !["build", "rust", "host", "service"].includes(one.kind));
  return { build: names(all.filter(one => one.kind === "build")), behind: names(behind), alone: names(others.toSorted((a, b) => (b.kind === "pages") - (a.kind === "pages"))) };
}

const unique = some => [...new Set(some)];
const isSame = (one, other) => JSON.stringify(one) === JSON.stringify(other);

/**
 * What is wrong with the parts themselves, whatever their tests say. Each entry is one sentence. `told` is what each part
 * put down, see `tell` in check.mjs.
 */
export function gaps({ plan, told, commit }) {
  const wrong = [], { build, behind, alone } = partsOf(plan), wanted = [...build, ...behind, ...alone];
  if (plan.commit !== commit) return [`the plan belongs to ${plan.commit?.slice(0, 7)}`];
  for (const name of wanted) {
    const its = told.filter(one => one.part === name);
    if (its.length !== 1) wrong.push(`${name} ${its.length === 0 ? "is missing" : "came twice"}`);
  }
  for (const one of told) {
    if (!wanted.includes(one.part)) wrong.push(`nobody asked for ${one.part}`);
    if (one.commit !== commit) wrong.push(`${one.part} ran ${one.commit?.slice(0, 7)}`);
    if (one.isStopped) wrong.push(`${one.part} was stopped`);
    // `main` can move while a check runs, and then another choice can have steps of the same names.
    if (!one.since || one.since !== plan.since || !isSame(one.guarded, plan.guarded)) wrong.push(`${one.part} compared with another state of the trunk`);
    if (!isSame(one.everyStep, plan.steps.map(step => step.name))) wrong.push(`${one.part} chose other steps than the plan`);
  }
  if (wrong.length > 0) return wrong;
  for (const { name } of plan.steps) {
    const kind = kindOf(name), its = told.filter(({ part }) => readPart(part).kind === kind).filter(({ part }) => isDivided(name) || readPart(part).at === 1);
    const ran = its.map(one => one.steps.find(step => step.name === name));
    if (name === "Web: build the page" && its.length === 0) continue;
    if (ran.length === 0 || ran.some(one => !one)) {
      wrong.push(`no part ran "${name}"`);
      continue;
    }
    // `none` is a share without a test, and only a repeat may find no time. Neither can have run something.
    const isGood = ({ is, isRepeat, share }) => ["pass", "FAIL", "not run"].includes(is) || !share?.ran.length && (is === "none" ? share?.all.length > 0 : is === "no time" && isRepeat);
    if (!ran.every(isGood)) wrong.push(`"${name}" has no result`);
    // One that failed says so by itself, and can have ended before it named its tests. If all named them, one that nobody ran still shows.
    if (!isDivided(name) || ran.some(one => one.is === "not run" || one.is === "FAIL" && !one.share?.all)) continue;
    if (kind === "rust" && !ran.every(one => Array.isArray(one.share?.untried))) wrong.push(`no part says which tests of "${name}" could not be tried`);
    const { all } = ran[0].share ?? {};
    if (!all || !ran.every(one => isSame(one.share?.all, all))) {
      wrong.push(`the parts of "${name}" do not agree on its tests`);
      continue;
    }
    // Only a repeat may lack time, because the same test has run once before it.
    const late = ran[0].isRepeat ? [...ran.flatMap(one => one.share.late ?? []), ...told.flatMap(one => one.late).filter(one => one.step === name).map(one => one.key)] : [];
    const has = new Set([...ran.flatMap(one => one.share.ran), ...late]), without = unique(all).filter(one => !has.has(one));
    if (without.length > 0) wrong.push(`no part ran ${without.length} of ${all.length} tests of "${name}", such as ${without[0]}`);
  }
  return wrong;
}

/**
 * The areas whose guards did not all run, because a test found that this computer lacks what it needs. It passes then or is skipped, and
 * only says so. What is not in a program at all, such as the tests for a Mac, counts for nothing here. The tests inside of a crate stand in no table of guards, nor do those of other languages, so these count for all.
 */
export function unsure(told) {
  const steps = told.flatMap(one => one.steps), programs = steps.flatMap(one => one.share?.untried ?? []).map(one => one.split(" ")[0]);
  if (steps.some(one => /\bNOT TRIED\b/.test(one.said)) || programs.some(one => /^orchard(_|$)/.test(one) || !/^[\w-]+$/.test(one))) return AREAS;
  return AREAS.filter(area => programs.some(one => guardsOfAreas([area]).includes(one)));
}

/** What a step of Node or Python skipped, with its reason, because its number alone tells nobody that a computer was too small. */
const skippedIn = ({ name, said }) => [...said.matchAll(/^ *ok \d+ - (.+) # SKIP (.+)$|^skipped (.+?): (.+)$/gm)].map(([, test, why, other, its]) => `${name}, skipped: ${test ?? other}: ${why ?? its}`);

/** One output in the words of check.mjs, which `judge` reads. A divided step stands in it once for each part. */
export function joined({ plan, told, seconds, what }) {
  const order = plan.steps.map(one => one.name);
  const all = told.flatMap(({ part, steps }) => steps.map(one => ({ ...one, is: one.is ?? "not run", from: readPart(part) })))
    .filter(one => !["none", "no time"].includes(one.is))
    .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name) || a.from.at - b.from.at)
    .filter((one, at, all) => one.name !== "Web: build the page" || one.is !== "pass" || all.findIndex(other => other.name === one.name) === at)
    .map(one => ({ ...one, name: one.from.of > 1 && isDivided(one.name) ? `${one.name}, ${one.from.at} of ${one.from.of}` : one.name, took: one.took ?? " ".repeat(8) }));
  const missed = unique(told.flatMap(one => one.repeated.missed)), brought = unique(told.flatMap(one => one.repeated.all));
  // Each part tried its own failures again, but only all together are more than a few by chance, see chance.mjs. A quick check tries none.
  const failures = told.flatMap(one => one.failures ?? []), says = verdict(failures, [], told.flatMap(one => one.unnamed ?? []));
  const without = unsure(told), guarded = plan.guarded.filter(one => !without.includes(one)), leftOut = unique([...told.flatMap(one => one.leftOut), ...told.flatMap(one => one.steps).flatMap(skippedIn)]);
  return [
    ...all.filter(one => one.is !== "not run").map(one => `\n== ${one.name}: ${one.command}\n${one.said}\n${one.is} ${one.took}  ${one.name}`),
    ...(says ? [`\n${says}`] : []),
    `\nWhat ran: ${what}, ${seconds.toFixed(1)} s:`,
    ...all.map(one => `${one.is.padEnd(7)} ${one.took}  ${one.name}`),
    ...(brought.length > 0 ? [`\nRepeated: ${brought.length - missed.length} of ${brought.length} new and changed tests${missed.length > 0 ? `. Not repeated: ${missed.slice(0, 20).join(", ")}${missed.length > 20 ? ` and ${missed.length - 20} more` : ""}` : ""}`] : []),
    ...(plan.testless && plan.testless === plan.steps.length && all.every(one => one.is === "pass") ? [`\n${saysNoTest(plan.testless)}`] : []),
    ...(guarded.length > 0 ? [`\nAll that guards ${guarded.join(", ")} ran.`] : []),
    ...(leftOut.length > 0 ? [`\nLeft out, so this is not the whole suite:\n${leftOut.map(one => `  ${one}`).join("\n")}`] : []),
  ].join("\n") + "\n";
}

/** How the whole ended, as `judge` says it. A failure counts even if a part is missing, and a pass only if none is. */
export function result({ plan, told, commit, seconds, what }) {
  const wrong = gaps({ plan, told, commit });
  const log = joined({ plan, told: told.filter(one => one.commit === commit), seconds, what });
  const isRed = told.some(one => one.commit === commit && one.steps.some(step => step.is === "FAIL"));
  if (wrong.length > 0 && !isRed) return { state: "error", title: `No result: ${wrong[0]}${wrong.length > 1 ? `, and ${wrong.length - 1} more` : ""}`, text: wrong.join("\n") };
  const said = judge({ code: isRed ? 1 : 0, log, runs: what });
  const missing = unsure(told).filter(one => plan.guarded.includes(one));
  if (said.state === "success" && missing.length > 0) said.title += `. Not all that guards ${missing.join(", ")} can run here`;
  if (wrong.length === 0) return said;
  // Nobody knows what the missing part would have said, so this is never red by chance only.
  return { ...said, ...(said.title.startsWith(ONLY_BY_CHANCE) && { title: `Failed, and ${wrong[0]}` }), text: `Besides: ${wrong.join("; ")}\n\n${said.text}` };
}

const { SHA: commit, RUNNER_TEMP: temporary = "", GITHUB_REPOSITORY: repository } = process.env, isLoaded = process.env.LOADED === "yes";
const TOLD = path(temporary, "told"), PLAN = path(TOLD, "plan.json"), PACKED = path(temporary, "built", "built.tar.zst"), BUILT = path(root, "target/check/built.json");
const event = () => JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const chosen = () => choose(event());
/** What check.mjs gets. No test may have the job's token, nor words such as CI, which change what tools do. check.mjs needs to know that GitHub throws the computer away, and hands that on to nobody. */
export const forCheck = env => ({ ...outside(env), ...(env.RUNNER_ENVIRONMENT === "github-hosted" && { ORCHARD_AT_GITHUB: "1" }) });
const env = { ...forCheck(process.env), ORCHARD_IN_LANE: "1", PLAYWRIGHT_BROWSERS_PATH: path(homedir(), process.platform === "darwin" ? "Library/Caches/ms-playwright" : ".cache/ms-playwright"), ...(isLoaded && envUnderLoad) };

/** What a test says could look like an order to the runner. Until it hears this word, it takes none. */
function quietly(what) {
  const word = crypto.randomUUID();
  console.log(`::stop-commands::${word}`);
  return Promise.resolve(what()).finally(() => console.log(`\n::${word}::`));
}
const check = (...more) => quietly(() => new Promise((done, failed) => {
  const child = spawn(process.execPath, ["scripts/check.mjs", ...chosen().flags, ...more], { cwd: root, env, stdio: "inherit" });
  child.on("error", failed).on("close", code => done(code ?? 1));
}));

async function plan() {
  mkdirSync(TOLD, { recursive: true });
  const code = await check("--plan", PLAN);
  if (code !== 0) return process.exitCode = code;
  const isMain = !event().pull_request, said = { ...JSON.parse(readFileSync(PLAN, "utf8")), began: Date.now(), isMain, othersWait: !isMain && process.env.OTHERS_WAIT !== "no" };
  writeFileSync(PLAN, JSON.stringify(said));
  // The trunk as it is now, for all parts, because it can move until they begin.
  const trunk = execFileSync("git", ["rev-parse", ORIGINS], { cwd: root, encoding: "utf8" }).trim();
  for (const [name, value] of Object.entries({ ...partsOf(said), trunk, most: isMain ? OF_A_MATRIX : PLACES })) {
    console.log(`${name}: ${JSON.stringify(value)}`);
    appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${JSON.stringify(value)}\n`);
  }
}

async function run(part) {
  mkdirSync(TOLD, { recursive: true });
  // The build is no test, and only gets slower by it.
  const ends = isLoaded && part !== "build" ? makeLoad() : undefined;
  if (ends) console.log(`Under load: ${LOAD.busy} programs that only count run beside these tests.`);
  try {
    process.exitCode = await check("--verbose", "--part", sayPart(readPart(part)), "--tell", path(TOLD, `${part.replaceAll(/\W/g, "-")}.json`));
  } finally {
    await ends?.();
  }
  const kept = keepFailed();
  if (kept) await quietly(() => console.log(kept));
}
/** For the step that makes a file of the run from it, also if what failed passed in the tries. Whatever goes wrong here changes nothing of the result. */
function keepFailed() {
  try {
    return sayKept(take(path(root, "web/test-results"), path(temporary, "failed")), "the files of this run whose names begin with \"failed-\"");
  } catch (error) {
    return `What failed page tests left could not be kept: ${error.message}`;
  }
}

/** All that `pnpm built` makes. A part with a real Host builds none of it, and serves both. */
export const PAGE = ["web/dist", "web/.components"];
function pack() {
  // A check that opens no page has neither.
  const made = PAGE.filter(one => existsSync(path(root, one))), missing = PAGE.filter(one => !made.includes(one));
  if (made.length > 0 && missing.length > 0) throw new Error(`The page was built, but ${missing.join(" and ")} is not there.`);
  mkdirSync(path(PACKED, ".."), { recursive: true });
  const { files } = JSON.parse(readFileSync(BUILT, "utf8")), list = path(temporary, "files");
  writeFileSync(list, [...files, "target/check/built.json", ...made].join("\n"));
  execFileSync("sh", ["-c", 'tar -c -T "$1" | zstd -T0 -3 -q -f -o "$2"', "sh", list, PACKED], { cwd: root, stdio: "inherit" });
}

function unpack() {
  execFileSync("sh", ["-c", 'zstd -d -q -c "$1" | tar -x', "sh", PACKED], { cwd: root, stdio: "inherit" });
  // The programs need the room, and check.mjs starts nothing below 10 GB.
  rmSync(PACKED);
  const { commit: its } = JSON.parse(readFileSync(BUILT, "utf8"));
  if (its !== commit) throw new Error(`These programs were built from ${its}, and not from ${commit}.`);
}

const cut = (text, most) => text.length <= most ? text : `${text.slice(0, most)}…`;
async function join() {
  const read = name => JSON.parse(readFileSync(path(TOLD, name), "utf8")), names = existsSync(TOLD) ? readdirSync(TOLD).filter(one => one.endsWith(".json") && one !== "plan.json") : [];
  const its = existsSync(PLAN) ? read("plan.json") : undefined, { runs } = chosen();
  const { state, title, text } = !its ? { state: "error", title: "No result: nobody planned this check. If only some jobs were started again, start all of them", text: "" }
    : result({ plan: its, told: names.map(read), commit, seconds: (Date.now() - its.began) / 1000, what: runs });
  await quietly(() => console.log(cut(`${title}.\nCommit ${commit}.\n\n${text}`, 60_000)));
  // For names.mjs, which compares them with those of the other whole run.
  if (its && !event().pull_request) await quietly(() => console.log(testsIn(joined({ plan: its, told: names.map(read), seconds: 0, what: runs })).map(one => TEST + one).join("\n")));
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `~~~~~~~~\n${cut(`${title}.\n\n${text}`, 30_000).replaceAll("~~~~~~~~", "~~~~~~~")}\n~~~~~~~~\n`);
  if (state !== "success") process.exitCode = 1;
  const { pull_request: pull } = event();
  // GitHub gives a fork no right to write here, whatever its workflow asks for. So no green mark may stand there either.
  if (pull && pull.head.repo?.full_name !== repository) {
    console.log("This comes from a fork, so its result stands only here and nobody can merge by it. Who may write to this repository can push the branch here.");
    return process.exitCode = 1;
  }
  execFileSync("gh", ["api", `repos/${repository}/statuses/${commit}`, "--silent", "-f", `context=${pull ? "Linux" : isLoaded ? UNDER_LOAD : AT_GITHUB}`, "-f", `state=${state}`, "-f", `description=${cut(title, 139)}`,
    "-f", `target_url=${process.env.GITHUB_SERVER_URL}/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`], { stdio: "inherit", timeout: 60_000 });
  appendFileSync(process.env.GITHUB_OUTPUT, `said=yes\nchance=${!pull && byChance(names.map(read)).length > 0 ? "yes" : "no"}\n`);
}

/** Those that passed in all tries and count all the same. merge.mjs reads them once somebody who may open an issue asks it to. */
const byChance = told => told.filter(one => one.commit === commit).flatMap(one => one.failures ?? []).filter(one => one.is === "held");
/** In a job of its own, because no job that checks a pull request may write this. */
function chance() {
  const again = byChance(readdirSync(TOLD).filter(one => one !== "plan.json").map(name => JSON.parse(readFileSync(path(TOLD, name), "utf8"))));
  if (again.length === 0) return;
  execFileSync("gh", ["api", `repos/${repository}/check-runs`, "--silent", "-f", `name=${CHANCE}`, "-f", `head_sha=${commit}`, "-f", "conclusion=neutral",
    "-f", `output[title]=${again.length} failed and then passed each time`, "-f", `output[summary]=node scripts/merge.mjs chance ${commit}`, "-f", `output[text]=What it reads:\n\n${hidden(again, "again")}`], { stdio: "inherit", timeout: 60_000 });
}

/** Minutes that all of `main` lets pull requests go first. After that it begins anyway, or with many of them it never would. */
const POLITE = 10;
/** How many checks of pull requests have a job that found no computer yet. One that still waits for another job is not in GitHub's list. */
const waiting = () => {
  const ask = (what, jq) => execFileSync("gh", ["api", `repos/${repository}/actions/${what}`, "--jq", jq], { encoding: "utf8", timeout: 60_000 }).split("\n").filter(Boolean);
  return ask("workflows/github.yml/runs?event=pull_request&per_page=50", '.workflow_runs[] | select(.status != "completed") | .id')
    .filter(id => ask(`runs/${id}/jobs?per_page=100`, '.jobs[] | select(.status == "queued") | .id').length > 0).length;
};
/** For `plan`, which has no right to ask. */
function others() {
  let says = "yes";
  try {
    says = waiting() > 0 ? "yes" : "no";
  } catch {
    console.log("GitHub does not say who waits, so this takes few computers.");
  }
  appendFileSync(process.env.GITHUB_OUTPUT, `wait=${says}\n`);
}
/** GitHub gives places in the order of asking. So whoever can wait has to do that before it asks. */
async function wait() {
  for (const end = Date.now() + POLITE * 60_000; Date.now() < end; await pause(30_000)) {
    let many;
    try {
      many = waiting();
    } catch {
      return console.log("GitHub does not say who waits, so this begins.");
    }
    if (many === 0) return console.log("No pull request waits for a computer.");
    console.log(`${many} checks of pull requests wait for a computer, so this waits too.`);
  }
  console.log(`This waited ${POLITE} minutes and begins now.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [name, ...more] = process.argv.slice(2), what = { plan, run, pack, unpack, join, wait, others, chance }[name];
  if (!what || more.length !== (name === "run" ? 1 : 0)) throw new Error("Usage: node scripts/github/parts.mjs plan | run <part> | pack | unpack | join | wait | others | chance");
  await what(...more);
}
