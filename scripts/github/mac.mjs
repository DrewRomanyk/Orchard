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
import { fileURLToPath } from "node:url";
import { hasRoom, MACS, macsVerdict, whyBroke } from "../macs-part.mjs";
import { whyFailed } from "../what-ran.mjs";
import { cut, forCheck, gaps, joined, quietly } from "./parts.mjs";

const OTHERS = "others";
/** What each Mac of a change plays. Each builds the tests of Rust itself, because the others would only wait for the one that does it. */
export const SHARES = ["rust:1/3", "rust:2/3", "rust:3/3", OTHERS];
/** Which parts of check.mjs these are, in this order. The plan names what there is beside Rust. */
export const partsOf = (share, { steps }) => share === OTHERS ? [...new Set(steps.map(one => one.kind))].filter(kind => !["build", "rust"].includes(kind)) : ["build", share];
/** What stands behind each result, so that nobody takes it for one of the owner's Mac. */
export const WHERE = ", on GitHub's Macs";

/** How all of it ended, in the words of the owner's Mac. `told` has what each part put down. */
export function result({ plan, told, commit, seconds }) {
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
  const isRed = its.some(one => one.steps.some(step => step.is === "FAIL")), log = joined({ plan, told: its, seconds, what: MACS });
  // What failed is a failure, also beside a part that is missing.
  const ended = macsVerdict(log, { code: isRed ? 1 : 0, cut: isRed ? undefined : broken[0]?.why ?? wrong, where: WHERE });
  // Such a test ends well and only says so. Its name also stands in the log, among what was left out.
  const untried = [...new Set(its.flatMap(one => one.steps).flatMap(one => one.share?.untried ?? []))];
  if (ended.state === "success" && untried.length > 0) ended.says += `. Not tried there: ${untried.length} of them`;
  return { ...ended, bad: [...ended.bad, ...broken], untried, log };
}

const { COMMIT: commit, RUNNER_TEMP: temporary = "", GITHUB_REPOSITORY: repository } = process.env, TOLD = path(temporary, "told");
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
/** Runs check.mjs of the commit, in whose copy this stands. No test gets the job's token, nor words such as CI. */
const check = (...args) => quietly(() => new Promise((done, failed) => {
  const env = { ...forCheck(process.env), ORCHARD_IN_LANE: "1", PLAYWRIGHT_BROWSERS_PATH: path(homedir(), "Library/Caches/ms-playwright") };
  delete env.COMMIT; delete env.SHARE;
  spawn(process.execPath, ["scripts/check.mjs", "--mac", ...args], { env, stdio: "inherit" }).on("error", failed).on("close", code => done(code ?? 1));
}));
async function play(share) {
  if (!SHARES.includes(share)) throw new Error(`The shares are ${SHARES.join(", ")}.`);
  mkdirSync(TOLD, { recursive: true });
  // Each tells the plan, because without one nobody could say what the others found.
  const began = Date.now(), plan = path(TOLD, named("plan", share));
  if (await check("--plan", plan) !== 0) return process.exitCode = 1;
  writeFileSync(plan, JSON.stringify({ ...read(plan), began }));
  for (const part of partsOf(share, read(plan))) {
    // Right to its place, because GitHub ends this too if the time is over.
    const isBuild = part === "build", tell = path(TOLD, named(part, ...(isBuild ? [share] : []))), isGood = await check("--verbose", "--part", part, "--tell", tell) === 0;
    // The build of the first one speaks for all, but one that failed speaks for itself.
    if (isBuild && isGood && share !== SHARES[0]) rmSync(tell);
    if (isGood) continue;
    process.exitCode = 1;
    if (!hasRoom(TOLD)) for (const has of whole(tell)) writeFileSync(tell, JSON.stringify({ ...has, isFull: true }));
    if (isBuild) return;
  }
}

async function say() {
  const files = (existsSync(TOLD) ? readdirSync(TOLD) : []).flatMap(name => whole(path(TOLD, name)).map(has => ({ isPlan: name.startsWith("plan-"), has })));
  const plans = files.filter(one => one.isPlan).map(one => one.has), told = files.filter(one => !one.isPlan).map(one => one.has), began = Math.min(...plans.map(one => one.began));
  const { state, says, bad, untried, log } = result({ plan: plans[0], told, commit, seconds: plans.length > 0 ? (Date.now() - began) / 1000 : 0 });
  const text = [says, ...(untried.length > 0 ? ["Not tried there. If the change touches what one of these is about, play it on an owner's Mac:", ...untried.map(one => `  ${one}`)] : []), `Commit ${commit}`].join("\n");
  // What each step said is long, and its own job has all of it. What ran, what was left out and what failed always stands here.
  const table = log.lastIndexOf("\nWhat ran: ");
  await quietly(() => console.log([cut(log.slice(0, table), 200_000), log.slice(table), ...bad.map(one => `== ${one.name}\n${whyFailed(one.said).text}\n`), text].join("\n")));
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `~~~~~~~~\n${text}\n~~~~~~~~\n`);
  execFileSync("gh", ["api", `repos/${repository}/statuses/${commit}`, "--silent", "-f", "context=Mac", "-f", `state=${state}`, "-f", `description=${says}`,
    "-f", `target_url=${process.env.GITHUB_SERVER_URL}/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`], { stdio: "inherit", timeout: 60_000 });
  appendFileSync(process.env.GITHUB_OUTPUT, "said=yes\n");
  // merge.mjs also wants that the run itself ended well.
  if (state !== "success") process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [name, ...more] = process.argv.slice(2), what = { play, say }[name];
  if (!what || more.length !== (name === "play" ? 1 : 0)) throw new Error("Usage: node scripts/github/mac.mjs play <share> | say");
  if (!/^[0-9a-f]{40}$/.test(commit ?? "")) throw new Error("COMMIT has to be the whole ID of a commit.");
  await what(...more);
}
