// Plays the Mac's part of a commit on GitHub's own Macs, for .github/workflows/mac.yml. `node scripts/merge.mjs mac <number> --at-github` starts it.
//
//   node scripts/github/mac.mjs play <share>    on one of the Macs, in the copy of the commit: a share of the tests in Rust such as rust:1/3, or the others
//   node scripts/github/mac.mjs say             in the last job: joins what all of them say, and writes the status `Mac` to that commit
//
// Both are always the scripts of `main`, whatever the commit has. `say` runs nothing of the commit, and what the Macs left is only data to it.
// A part that is missing, was cut or ran another commit is no pass, see `gaps`, and a red one names its tests, see macs-part.mjs.
// docs/decisions/005-join.md has the reasons.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join as path } from "node:path";
import { fileURLToPath } from "node:url";
import { MACS, macsVerdict } from "../macs-part.mjs";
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
  if (!plan) return { state: "error", says: `No result: nobody planned it. If only some jobs were started again, start all of them${WHERE}`, bad: [], untried: [], log: "" };
  // The build stands once in it, and each Mac needs its own.
  const wanted = [...new Set(SHARES.flatMap(share => partsOf(share, plan)))], [wrong] = gaps({ plan, told, commit, wanted });
  const its = told.filter(one => one.commit === commit), red = its.filter(one => one.steps.some(step => step.is === "FAIL")), log = joined({ plan, told: its, seconds, what: MACS });
  // What failed in a part that nobody cut is a failure, also beside one that is missing.
  const ended = macsVerdict(log, { code: red.length > 0 ? 1 : 0, cut: red.some(one => !one.isStopped) ? undefined : wrong, where: WHERE });
  // Such a test ends well and only says so. Its name also stands in the log, among what was left out.
  const untried = [...new Set(its.flatMap(one => one.steps).flatMap(one => one.share?.untried ?? []))];
  if (ended.state === "success" && untried.length > 0) ended.says += `. Not tried there: ${untried.length} of them`;
  return { ...ended, untried, log };
}

const { COMMIT: commit, RUNNER_TEMP: temporary = "", GITHUB_REPOSITORY: repository } = process.env, TOLD = path(temporary, "told"), PLAN = path(TOLD, "plan.json");
const read = file => JSON.parse(readFileSync(file, "utf8"));

/** Runs check.mjs of the commit, in whose copy this stands. No test gets the job's token, nor words such as CI. */
const check = (...args) => quietly(() => new Promise((done, failed) => {
  const env = { ...forCheck(process.env), ORCHARD_IN_LANE: "1", PLAYWRIGHT_BROWSERS_PATH: path(homedir(), "Library/Caches/ms-playwright") };
  delete env.COMMIT; delete env.SHARE;
  spawn(process.execPath, ["scripts/check.mjs", "--mac", ...args], { env, stdio: "inherit" }).on("error", failed).on("close", code => done(code ?? 1));
}));
async function play(share) {
  if (!SHARES.includes(share)) throw new Error(`The shares are ${SHARES.join(", ")}.`);
  mkdirSync(TOLD, { recursive: true });
  const began = Date.now(), plan = share === OTHERS ? PLAN : path(temporary, "plan.json");
  if (await check("--plan", plan) !== 0) return process.exitCode = 1;
  writeFileSync(plan, JSON.stringify({ ...read(plan), began }));
  for (const part of partsOf(share, read(plan))) {
    // The build of the first one speaks for all. If another one fails, its tests are missing.
    const tell = path(part === "build" && share !== SHARES[0] ? temporary : TOLD, `${part.replaceAll(/\W/g, "-")}.json`);
    if (await check("--verbose", "--part", part, "--tell", tell) !== 0) process.exitCode = 1;
    if (part === "build" && process.exitCode) return;
  }
}

async function say() {
  const names = existsSync(TOLD) ? readdirSync(TOLD).filter(one => one.endsWith(".json") && one !== "plan.json") : [], plan = existsSync(PLAN) ? read(PLAN) : undefined;
  const { state, says, untried, log } = result({ plan, told: names.map(name => read(path(TOLD, name))), commit, seconds: plan ? (Date.now() - plan.began) / 1000 : 0 });
  const text = [says, ...(untried.length > 0 ? ["Not tried there. If the change touches what one of these is about, play it on an owner's Mac:", ...untried.map(one => `  ${one}`)] : []), `Commit ${commit}`].join("\n");
  await quietly(() => console.log(`${cut(log, 200_000)}\n${text}`));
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
