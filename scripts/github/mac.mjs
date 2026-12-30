// Plays the Mac's part of a commit on GitHub's own Macs, for .github/workflows/mac.yml. `node scripts/merge.mjs mac <number> --at-github` starts it.
//
//   node scripts/github/mac.mjs play <share>    on one of the Macs, in the copy of the commit: a share of the tests in Rust such as rust:1/3, or the others
//   node scripts/github/mac.mjs say             in the last job: joins what all of them say, and writes the status `Mac` to that commit
//
// Both are always the scripts of `main`, whatever the commit has. `say` runs nothing of the commit, and what the Macs left is only data to it.
// A part that is missing, was cut or ran another commit is no pass, see `gaps`, and a red one names its tests, see macs-part.mjs.
// docs/decisions/005-join.md has the reasons.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join as path } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { hasRoom, MACS, macsVerdict, whyBroke } from "../macs-part.mjs";
import { TRUNK } from "../trunk.mjs";
import { failedByThemselves, failedSoFar, whyFailed } from "../what-ran.mjs";
import { cut, forCheck, gaps, joined, quietly } from "./parts.mjs";

const OTHERS = "others";
/** What each Mac of a change plays. Each builds the tests of Rust itself, because the others would only wait for the one that does it. */
export const SHARES = ["rust:1/3", "rust:2/3", "rust:3/3", OTHERS, "lint"];
/** Which parts of check.mjs these are, in this order. The plan names what there is beside Rust. */
export const partsOf = (share, { steps }) => share === OTHERS ? [...new Set(steps.map(one => one.kind))].filter(kind => !["build", "rust", "lint"].includes(kind)) : share === "lint" ? ["lint"] : ["build", share];
/** What stands behind each result, so that nobody takes it for one of the owner's Mac. */
export const WHERE = ", on GitHub's Macs";
/**
 * Tests that pass without one thing that they ask on an owner's Mac: whether macOS hides its own programs, whose protection is off here. The
 * rest of them counts. Any other test that could not try something, or one of these for another reason, leaves no result, or a pass would
 * say more than what was played. So a new one first needs somebody who decides that, and stands here then.
 */
export const UNPROTECTED = ["killed-host what_hides_from_a_dead_host_is_found_by_the_next_one", "process hidden::what_surely_belongs_to_a_run_ends_with_it_and_the_rest_is_only_named",
  "process hidden::a_host_that_started_again_finds_what_hides_too", "process hidden::what_is_left_in_the_session_of_a_dead_guard_is_only_named", "run-through-a-plugin an_agent_that_hides_from_the_guard_is_not_taken_for_ended"];
export const WITHOUT = "Not tried: whether macOS hides its own programs, because its protection is off";
const ALLOWED = new Set(UNPROTECTED.map(one => `Rust: ${MACS}, ${one.split(" ")[1]}. ${WITHOUT}`));
const HIDES = { process: "crates/runner/tests/process/hidden.rs" }, PROTECTION = "crates/runner/tests/common/protection.rs";
/** What of that list the tests in Rust no longer have. check-repo.mjs asks for it, because that runs for every change. */
export const wrongUntried = read => [...UNPROTECTED.filter((one) => {
  const [program, name] = one.split(" ");
  return !new RegExp(`#\\[(tokio::)?test[^]{0,200}?\\bfn ${name.split("::").at(-1)}\\(`).test(read(HIDES[program] ?? `journeys/${program}.rs`));
}), ...read(PROTECTION).includes(`println!("${WITHOUT}");`) ? [] : [WITHOUT]];
/** The first that could not be tried and has no place in that list. The log has the reason that it gave. */
const notAllowed = (told, untried) => untried.find(one => !UNPROTECTED.includes(one)) ?? told.flatMap(one => one.leftOut).find(line => line.includes("Not tried: ") && !ALLOWED.has(line))?.split(". Not tried: ")[0]
  ?? told.flatMap(one => one.steps).find(one => /\bNOT TRIED\b/.test(one.said))?.name;

/** How all of it ended, in the words of the owner's Mac. `told` has what each part put down, and `soFar` what one had seen fail before it ended. */
export function result({ plan, told, soFar = [], commit, seconds }) {
  if (!plan) return { state: "error", says: `No result: no Mac said anything${WHERE}`, bad: [], untried: [], log: "" };
  // The build stands once in it, and each Mac needs its own.
  const wanted = [...new Set(SHARES.flatMap(share => partsOf(share, plan)))], [wrong] = gaps({ plan, told, commit, wanted });
  // What only broke did so on one Mac, by what stopped, filled or cut off that one. It excuses nothing on another.
  const broken = [], its = told.filter(one => one.commit === commit).map(one => ({ ...one, steps: one.steps.map((step) => {
    const why = step.is === "FAIL" && whyBroke(step, { isFull: one.isFull, cut: one.isStopped ? `${one.part} was stopped` : undefined });
    if (!why) return step;
    broken.push({ ...step, why });
    return { ...step, is: "not run" };
  }) }));
  // A part that came to its end knows more than this. macsVerdict counts such a line by itself, whatever cut the rest.
  const lost = soFar.filter(one => one.commit === commit && !its.some(other => other.part === one.part && !other.isStopped)).map(one => one.line);
  const isRed = its.some(one => one.steps.some(step => step.is === "FAIL")), log = [...lost, joined({ plan, told: its, seconds, what: MACS })].join("\n");
  // Such a test ends well and only says so. Its name also stands in the log, among what was left out.
  const untried = [...new Set(its.flatMap(one => one.steps).flatMap(one => one.share?.untried ?? []))], other = notAllowed(its, untried);
  // What failed is a failure, also beside a part that is missing.
  const ended = macsVerdict(log, { code: isRed ? 1 : 0, cut: isRed ? undefined : broken[0]?.why ?? wrong ?? (other && `not tried there: ${other}`), where: WHERE });
  if (ended.state === "success" && untried.length > 0) ended.says += `. Not tried there: ${untried.length} of them`;
  return { ...ended, bad: [...ended.bad, ...broken], untried, log };
}

const { COMMIT: commit, RUNNER_TEMP: temporary = "", GITHUB_REPOSITORY: repository } = process.env, TOLD = path(temporary, "told"), VERDICT = path(temporary, "verdict.json");
const read = file => JSON.parse(readFileSync(file, "utf8"));
const named = (...words) => `${words.join("-").replaceAll(/\W/g, "-")}.json`;

/** What a file has, or nothing. A disk that is full can leave half of one, and then that part is missing. */
function whole(file) {
  try {
    return [read(file)];
  } catch {
    return [];
  }
}
/** What check.mjs says as soon as a test of Rust or of a page has failed, while the rest still runs. */
const SO_FAR = /^So far: .+ failed, first with .+\. The rest still runs\.$/;
/** The same of the step that this line says has failed. Tests in other languages are named only in what their step said, so all of it is needed. */
function firstOf(lines) {
  if (!/^FAIL .{8,9} {2}\S/.test(lines.at(-1))) return;
  const [named] = failedSoFar(`\n${lines.join("\n")}\n`).steps.flatMap(({ name, said }) => failedByThemselves(said).slice(0, 1).map(test => `So far: ${name} failed, first with ${test}. The rest still runs.`));
  return named;
}
/** Runs check.mjs of the commit, in whose copy this stands, and hands `heard` each line at once. No test gets the job's token, nor words such as CI. */
const check = (args, heard = () => {}) => quietly(() => new Promise((done, failed) => {
  const env = { ...forCheck(process.env), ORCHARD_IN_LANE: "1", PLAYWRIGHT_BROWSERS_PATH: path(homedir(), "Library/Caches/ms-playwright") };
  delete env.COMMIT; delete env.SHARE;
  const child = spawn(process.execPath, ["scripts/check.mjs", "--mac", ...args], { env, stdio: ["inherit", "pipe", "inherit"] }).on("error", failed).on("close", code => done(code ?? 1));
  child.stdout.pipe(process.stdout, { end: false });
  createInterface({ input: child.stdout }).on("line", heard);
}));
async function play(share) {
  if (!SHARES.includes(share)) throw new Error(`The shares are ${SHARES.join(", ")}.`);
  mkdirSync(TOLD, { recursive: true });
  // Each tells the plan, because without one nobody could say what the others found.
  const began = Date.now(), plan = path(TOLD, named("plan", share));
  if (await check(["--plan", plan]) !== 0) return process.exitCode = 1;
  writeFileSync(plan, JSON.stringify({ ...read(plan), began }));
  for (const part of partsOf(share, read(plan))) {
    // Right to its place, because GitHub ends this too if the time is over.
    const isBuild = part === "build", tell = path(TOLD, named(part, ...(isBuild ? [share] : [])));
    // At once, because this Mac can end before the part writes its result, and what failed by then did fail. On a full disk nobody knows that.
    const lines = [], isGood = await check(["--verbose", "--part", part, "--tell", tell], (said) => {
      lines.push(said);
      const line = SO_FAR.test(said) ? said : firstOf(lines);
      if (line && hasRoom(TOLD)) writeFileSync(path(TOLD, named("so-far", part)), JSON.stringify({ commit, part, line }));
    }) === 0;
    // The build of the first one speaks for all, but one that failed speaks for itself.
    if (isBuild && isGood && share !== SHARES[0]) rmSync(tell);
    if (isGood) continue;
    process.exitCode = 1;
    if (!hasRoom(TOLD)) for (const has of whole(tell)) writeFileSync(tell, JSON.stringify({ ...has, isFull: true }));
    if (isBuild) return;
  }
}

/** Seconds before each further try to write the status. */
const LATER = [5, 20, 60];
/** Hands GitHub the status, and says whether it took it. A red one that got lost would let somebody play the same commit again until it is green. */
async function write(at = commit) {
  for (const wait of [...LATER, 0]) {
    try {
      execFileSync("gh", ["api", `repos/${repository}/statuses/${at}`, "--silent", "--method", "POST", "--input", VERDICT], { stdio: "inherit", timeout: 60_000 });
      return true;
    } catch (error) {
      console.log(`GitHub did not take the status: ${error.message}`);
      await pause(wait * 1000);
    }
  }
  return false;
}
export function reports(folder) {
  const files = (existsSync(folder) ? readdirSync(folder) : []).flatMap(name => whole(path(folder, name)).map(has => ({ name, has }))), those = begin => files.filter(({ name }) => name.startsWith(begin)).map(one => one.has);
  const plans = those("plan-"), soFar = those("so-far-"), told = files.map(one => one.has).filter(one => ![...plans, ...soFar].includes(one)), began = Math.min(...plans.map(one => one.began));
  return { plan: plans[0], told, soFar, commit, seconds: plans.length > 0 ? (Date.now() - began) / 1000 : 0 };
}
async function say() {
  const current = reports(TOLD), previous = path(temporary, "previous");
  let answer = result(current);
  if (process.env.GITHUB_EVENT_NAME === "merge_group" && existsSync(previous)) {
    const first = reports(previous);
    const earlier = result({ ...first, plan: first.plan ?? current.plan });
    if (earlier.state === "failure") answer = { ...earlier, log: `First attempt: ${earlier.says}\nSecond attempt: ${answer.says}\n${earlier.log}` };
  }
  const { state, says, bad, untried, log } = answer;
  // First of all, because the next step of the workflow writes it if this one ends before it could.
  writeFileSync(VERDICT, JSON.stringify({ context: "Mac", state, description: says, target_url: `${process.env.GITHUB_SERVER_URL}/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}` }));
  const text = [says, ...(untried.length > 0 ? ["Not tried there. If the change touches what one of these is about, play it on an owner's Mac:", ...untried.map(one => `  ${one}`)] : []), `Commit ${commit}`].join("\n");
  // What each step said is long, and its own job has all of it. What ran, what was left out and what failed always stands here.
  const table = log.lastIndexOf("\nWhat ran: ");
  await quietly(() => console.log([cut(log.slice(0, table), 200_000), log.slice(table), ...bad.map(one => `== ${one.name}\n${whyFailed(one.said).text}\n`), text].join("\n")));
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `~~~~~~~~\n${text}\n~~~~~~~~\n`);
  // Not thrown, or the end of the log would be lost, and then it is the only place that has this.
  if (!await write()) return process.exitCode = 1;
  appendFileSync(process.env.GITHUB_OUTPUT, "said=yes\n");
  if (process.env.GITHUB_EVENT_NAME === "merge_group") {
    appendFileSync(process.env.GITHUB_OUTPUT, `state=${state}\ncommit=${commit}\n`);
    // A speculative parent can cause this red and then disappear. Only a join with main can mark the branch.
    if (state === "failure") {
      const get = path => JSON.parse(execFileSync("gh", ["api", `repos/${repository}/${path}`], { encoding: "utf8", timeout: 60_000 }));
      const { parents } = get("git/commits/" + commit);
      if (parents.length !== 2 || parents[0].sha !== process.env.BASE || !/^[0-9a-f]{40}$/.test(parents[1].sha)) throw new Error("No reviewed head in this group.");
      if (process.env.BASE === process.env.JUDGE || get("git/ref/heads/" + TRUNK).object.sha === process.env.BASE) await write(parents[1].sha);
    }
  }
  // merge.mjs also wants that the run itself ended well.
  if (state !== "success") process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [name, ...more] = process.argv.slice(2), what = { play, say }[name];
  if (!what || more.length !== (name === "play" ? 1 : 0)) throw new Error("Usage: node scripts/github/mac.mjs play <share> | say");
  if (!/^[0-9a-f]{40}$/.test(commit ?? "")) throw new Error("COMMIT has to be the whole ID of a commit.");
  await what(...more);
}
