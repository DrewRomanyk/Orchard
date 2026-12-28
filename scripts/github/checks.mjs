// What the workflow .github/workflows/check.yml runs on the owner's computer, once it has the commit:
//
//   node scripts/github/checks.mjs run    checks this copy in the lane and puts down how that ended
//   node scripts/github/checks.mjs say    says so at the commit, and ends well only if it passed
//
// `say` is a step of its own, because it also runs after somebody cut the first one. Then nothing was put down, and that
// is no result. Only a check that says of each of its steps that it passed has passed.
//
// A joint change gets two jobs. If two computers take them in time, each checks one half, and join.mjs puts both together.
// Otherwise the first one checks the whole, and a job that comes later has nothing to do.
import { execFile, execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { NO_RESULT, REPLACED } from "../lane.mjs";
import { CHANCE, overdue, readIssues } from "../chance-issues.mjs";
import { HALVES, hidden, last, ONLY_BY_CHANCE, QUICK, read, whyFailed } from "../what-ran.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
/** Each checkout builds some 6 GB, and cargo never throws away what is old. */
const MOST_BUILT = 20;
const FULL = 73;

/** What runs for a push of `next`, a joint pull request and any other, which gets the quick check. A name of a branch is only ever one argument of a program. */
export function choose(event) {
  const branch = event.pull_request?.head.ref ?? "next";
  if (!event.pull_request) return { branch, runs: "the whole", flags: ["--browser"], leaves: true };
  const [, train] = /^train\/([a-z0-9][a-z0-9-]*)$/.exec(branch) ?? [];
  return train ? { branch, train, runs: "the whole" } : { branch, runs: QUICK, flags: ["--quick", "origin/next", "--browser"] };
}

/** Where the jobs of one run find each other. It is always green, because a status that stays open would look like a check that runs. Nothing here decides what passed, so whoever writes here can only waste time. */
export const WHO = "join/Linux: who checks";
const ALONE = "alone";
/** Of each job in this run what it wrote first, in the order in which GitHub got it. `key` is the run and which try of it. */
const wordsOf = (statuses, key) => statuses.filter(one => one.context === WHO).toSorted((a, b) => a.id - b.id)
  .flatMap(({ description }) => {
    const [, its, part, word, processors] = /^(\S+), job (\d+): (here|alone), (\d+) processors$/.exec(description) ?? [];
    return its === key ? [{ part: Number(part), word, processors: Number(processors) }] : [];
  });
export const wordFor = (key, part, word, processors) => `${key}, job ${part}: ${word}, ${processors} processors`;

/**
 * What a job does, from all that the jobs of its run have written: a half, "whole", "nothing", or undefined while it waits.
 * Both read the same words in the same order, so both come to the same. Whoever came after the other had given up waiting
 * does nothing. The one with more processors takes the half with the Rust tests, which needs them more.
 */
export function shareOf(statuses, key, part) {
  const words = wordsOf(statuses, key), at = (whose, word) => words.findIndex(one => one.word === word && (one.part === part) === whose);
  const [mine, its, iGaveUp, itGaveUp] = [at(true, "here"), at(false, "here"), at(true, ALONE), at(false, ALONE)];
  if (mine < 0) return undefined;
  if (itGaveUp >= 0 && itGaveUp < mine) return "nothing";
  if (its < 0 || iGaveUp >= 0 && iGaveUp < its) return iGaveUp < 0 ? undefined : "whole";
  const [me, other] = [words[mine], words[its]];
  return me.processors > other.processors || me.processors === other.processors && me.part < other.part ? "rest" : "pages";
}

/** Waits for the other job of this run for as long as `most` says, and then takes the whole. */
export async function share({ read, write, key, part, processors, most = 120_000, step = 5000 }) {
  await write(wordFor(key, part, "here", processors));
  for (const end = Date.now() + most; Date.now() < end; await pause(step)) {
    const its = shareOf(await read(), key, part);
    if (its) return its;
  }
  await write(wordFor(key, part, ALONE, processors));
  // The other may have come just before that, and then it counts on this one.
  for (let tries = 0; tries < 5; tries++) {
    const its = shareOf(await read(), key, part);
    if (its) return its;
    await pause(step);
  }
  return "whole";
}

const cut = (text, most) => text.length <= most ? text : `${text.slice(0, most)}…`;
const NONE = "No result";

/** How a check ended, from its exit code and its output. `state` is what GitHub calls it: success, failure, or error for no result. */
export function judge({ code, log, runs, train, half, said = "" }) {
  const none = why => ({ state: "error", title: `${NONE}: ${why}`, text: last(train ? said : log) });
  if (code === REPLACED) return none("a newer check of this branch took its place");
  if (code === FULL) return none("the disk is too full");
  if (code === NO_RESULT || code === null || code > 128) return none("it was stopped, cut or could not start");
  if (train) {
    // join.mjs judges it and has written it down at the commit.
    const [, what, is] = /^\*\*Linux, (the whole|all but the pages|the pages), at \w+: (passed(?:, with \d+ tests? that failed once)?|FAILED)\.\*\* /m.exec(said) ?? [];
    if (what !== (half ? HALVES[half] : runs)) return none("join.mjs did not come to one");
    const isGood = code === 0 && is !== "FAILED" && /^Written down: /m.test(said), isPlain = is === "passed";
    return {
      state: isGood ? "success" : "failure",
      title: !isGood ? /^The verdict: (.+)$/m.exec(said)?.[1] ?? "Failed" : isPlain ? `Passed ${what}, for the joint merge` : `P${is.slice(1)}. ${what[0].toUpperCase()}${what.slice(1)}, for the joint merge`,
      text: isGood && isPlain ? "" : cut(said, 20_000),
    };
  }
  const { steps, ran, passed, failed, skipped, leftOut, verdict } = read(log);
  const wrong = steps.filter(one => one.is === "FAIL"), notRun = steps.filter(one => one.is === "not run").map(one => one.name);
  const left = leftOut && `Left out here:\n${leftOut}`;
  if (code === 0 && ran === runs && passed > 0 && failed === 0 && steps.every(one => one.is === "pass")) {
    const mac = /^ +The Mac's part, which this change needs/m.test(leftOut) ? "A Mac still has to run its part" : "Without the Mac's part";
    return { state: "success", title: `Passed ${runs}: ${passed} tests, ${skipped} skipped. ${runs === QUICK ? "No permission to merge: the joint check runs the whole. " : ""}${mac}`, text: left };
  }
  if (wrong.length === 0) return { state: "failure", title: code === 0 ? "Failed: it does not say that everything passed" : `Failed with ${code} before any step did`, text: last(log) };
  const parts = wrong.slice(0, 5).map(({ name, said }) => {
    const { line, text } = whyFailed(said);
    return `== ${name}: ${cut(line, 500)}\n${text}`;
  });
  if (wrong.length > 5) parts.push(`Failed too: ${wrong.slice(5).map(one => one.name).join(", ")}`);
  if (notRun.length > 0) parts.push(`Not run, because something before it failed: ${notRun.join(", ")}`);
  // More than three by chance are a sign that something bigger is wrong.
  const [, byChance] = /^The verdict: FAILED: ([1-3] tests?) passed in all tries, and still counts$/m.exec(verdict) ?? [], names = wrong.map(one => one.name).join(", ");
  return { state: "failure", title: byChance ? `${ONLY_BY_CHANCE}: ${byChance} passed in all tries` : `${verdict ? "Red, and real" : "Failed"}: ${names}`, text: [verdict, ...parts, left].filter(Boolean).join("\n\n") };
}

/** What a check said last on its way. A status takes no more than 140 letters. */
export const soFar = log => cut(log.match(/^So far: .+$/gm)?.at(-1) ?? "", 139);

const outcome = () => join(process.env.RUNNER_TEMP, "outcome.json");
/** What this job took, from before it runs, so that `say` also knows it of one that was cut. */
const taken = () => join(process.env.RUNNER_TEMP, "taken.json");
/** GitHub does not always answer, and here each question may be asked twice. */
function gh(args, more = 2) {
  try {
    return execFileSync("gh", ["api", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 60_000, maxBuffer: 1 << 26 });
  } catch (error) {
    if (more === 0) throw error;
    return gh(args, more - 1);
  }
}
const put = (context, state, description, url) => gh([`repos/${process.env.GITHUB_REPOSITORY}/statuses/${process.env.SHA}`, "--silent", "-f", `context=${context}`, "-f", `state=${state}`, "-f", `description=${cut(description, 139)}`, ...(url ? ["-f", `target_url=${url}`] : [])]);
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

async function run() {
  const chosen = choose(JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")));
  const { branch, train, runs, flags, leaves } = chosen, { SHA: commit } = process.env, target = join(root, "target");
  if (git("rev-parse", "HEAD") !== commit) throw new Error("This copy is not at the commit to check.");
  // GitHub gives two jobs to whatever begins like a joint change, also if its name is none.
  if (!train && process.env.PART === "2") return writeFileSync(taken(), JSON.stringify({ commit, its: "nothing" }));
  if (existsSync(target) && Number(execFileSync("du", ["-s", "--block-size=1G", target], { encoding: "utf8" }).split("\t")[0]) > MOST_BUILT) rmSync(target, { recursive: true });
  const own = mkdtempSync(join(tmpdir(), "orchard-from-github-")), log = join(process.env.RUNNER_TEMP, "../last-check.log"), result = join(own, "result.json");
  // Not in the folder that the runner empties at the end, and only ever one.
  writeFileSync(log, "");
  // The lane takes away what GitHub adds, and with it the names that begin like that.
  let half;
  if (train) {
    const { GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: id, GITHUB_RUN_ATTEMPT: attempt, PART: part } = process.env;
    const its = await share({ key: `${id}.${attempt}`, part: Number(part), processors: availableParallelism(), write: word => put(WHO, "success", word),
      read: () => JSON.parse(gh([`repos/${repository}/commits/${commit}/statuses?per_page=100`])) });
    console.log(its === "nothing" ? "The other job came long before and checks the whole." : `This job checks ${HALVES[its] ?? runs}.`);
    writeFileSync(taken(), JSON.stringify({ commit, its }));
    if (its === "nothing") return;
    if (its !== "whole") half = its;
  }
  const env = { ...process.env, ORCHARD_CHECK_LOG: log, TMPDIR: own,
    // Otherwise the page tests look for a browser in node_modules, where there is none.
    PLAYWRIGHT_BROWSERS_PATH: join(homedir(), ".cache/ms-playwright") };
  const command = train ? ["scripts/join.mjs", "check", train, "--here", ...(half ? ["--half", half] : [])] : ["scripts/lane.mjs", "--with-input", "--branch", branch, "--commit", commit, "--", "sh", "-c",
    `{ mise exec -- pnpm --dir web install --frozen-lockfile && mise exec -- pnpm --dir web exec playwright install chromium && mise exec -- node scripts/check.mjs --verbose "$@"; } >> "$ORCHARD_CHECK_LOG" 2>&1`,
    "check", ...flags, ...(leaves ? ["--write", result] : [])];
  // The lane ends with whoever holds its input, and join.mjs holds the one of its own.
  const child = spawn(process.execPath, command, { cwd: root, env, stdio: ["pipe", "pipe", "inherit"] });
  let said = "", isStopped = false;
  child.stdout.on("data", part => {
    said += part;
    if (!train) process.stdout.write(part);
  });
  const stop = () => {
    isStopped = true;
    child.kill("SIGTERM");
  };
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, stop);
  // Long before the end somebody can read what failed first. This process ends only after gh does, so the result comes later.
  let told = "";
  const tells = setInterval(() => {
    const its = train ? /^train\/.+ The log: (.+)$/m.exec(said)?.[1] : log, now = its && existsSync(its) ? soFar(readFileSync(its, "utf8")) : "";
    if (!now || now === told) return;
    told = now;
    execFile("gh", ["api", `repos/${process.env.GITHUB_REPOSITORY}/statuses/${commit}`, "--silent", "-f", "context=Linux", "-f", "state=pending", "-f", `description=${half ? cut(`${HALVES[half]}: ${now}`, 139) : now}`], { timeout: 60_000 }, () => {});
  }, 5000);
  const code = await new Promise((done, failed) => child.on("error", failed).on("close", done));
  clearInterval(tells);
  if (!isStopped) writeFileSync(outcome(), JSON.stringify({ commit, base: git("merge-base", "origin/next", "HEAD"), ...judge({ code, log: readFileSync(log, "utf8"), runs, train, half, said }),
    again: leaves && existsSync(result) ? JSON.parse(readFileSync(result, "utf8")).again.filter(one => one.is === "held") : [] }));
  // Last, because nothing here says how the check ended. Tests leave folders that nobody may open. Only folders, because
  // a file can have a second name elsewhere. before-job.sh takes what still stays.
  execFileSync("sh", ["-c", 'find "$1" -type d ! -perm -700 -exec chmod u+rwx {} \\;; rm -rf "$1" || true', "sh", own], { stdio: "inherit" });
}

/** The tests that failed by chance and that nobody repaired in time. */
function late() {
  try {
    const some = overdue(readIssues((...args) => execFileSync("gh", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 })));
    return some.length > 0 ? ["", "Failed by chance, and nobody repaired it in time:", ...some.map(one => `  ${one}`)] : [];
  } catch {
    return ["", "Nobody could read which tests failed by chance and wait for their repair."];
  }
}

const both = () => execFileSync(process.execPath, ["scripts/join.mjs", "halves", process.env.SHA], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: 200_000 });

/** Says how both halves ended. Looks again after that, because the other job may have done the same meanwhile. */
function sayBoth(title, page) {
  for (let now = both(), before; now !== before; [before, now] = [now, both()]) {
    const { state, says } = JSON.parse(now);
    put("Linux", state, state === "success" ? `Passed the whole in two halves, for the joint merge. ${says}` : state === "pending" ? `One half has ended: ${title}` : `One half has no pass. ${says}`, page);
  }
}

/** A job that never got to its part must not hide how the other one ended. */
function sayOther(state, title, page) {
  const now = JSON.parse(both());
  if (["success", "failure"].includes(now.state)) put("Linux", now.state, `The other job checked it. ${now.says}`, page);
  else put("Linux", state, title, page);
}

function say() {
  const { SHA: commit, GITHUB_REPOSITORY: repository, GITHUB_SERVER_URL: server, GITHUB_RUN_ID: id } = process.env;
  const of = path => [existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {}].find(one => one.commit === commit);
  const { its } = of(taken()) ?? {}, half = HALVES[its];
  if (its === "nothing") return console.log("The other job checks all of it, and says how it ended.");
  const ended = of(outcome()), { state, title, text = "", base, again = [] } = ended ?? { state: "error", title: `${NONE}: it was stopped or cut before its end` };
  const page = `${server}/${repository}/actions/runs/${id}`;
  if (half) {
    // join.mjs writes a half down only with a result. Without one, nothing may stand there as if it still ran. What it
    // names stays: the result before this one, which says what has failed by chance.
    const context = `join/Linux: ${half}`, now = JSON.parse(gh([`repos/${repository}/commits/${commit}/status?per_page=100`])).statuses.find(one => one.context === context);
    if (state === "error" || now?.state !== "success" && now?.state !== "failure") put(context, "error", state === "error" ? title : `${NONE}: nobody could write it down`, now?.target_url);
    sayBoth(title, page);
  } else if (!its && !ended && choose(JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"))).train) sayOther(state, title, page);
  else put("Linux", state, title, page);
  // join.mjs reads that, once somebody who may open an issue asks it to.
  if (again.length > 0) execFileSync("gh", ["api", `repos/${repository}/check-runs`, "--silent", "-f", `name=${CHANCE}`, "-f", `head_sha=${commit}`, "-f", "conclusion=neutral",
    "-f", `output[title]=${again.length} failed and then passed each time`, "-f", `output[summary]=node scripts/join.mjs chance ${commit}`, "-f", `output[text]=What it reads:\n\n${hidden(again, "again")}`], { stdio: "inherit", timeout: 60_000 });
  const clean = [`${title}.`, `Commit ${commit.slice(0, 7)}${base ? `, which left next at ${base.slice(0, 7)}` : ""}.`, "", cut(text, 30_000), ...late()].join("\n").replaceAll(homedir(), "~").trimEnd();
  // What a test says could look like an order to the runner. Until it hears this word, it takes none.
  const word = crypto.randomUUID();
  console.log(`::stop-commands::${word}\n${clean}\n::${word}::`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `~~~~~~~~\n${clean.replaceAll("~~~~~~~~", "~~~~~~~")}\n~~~~~~~~\n`);
  if (state !== "success") process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const what = { run, say }[process.argv[2]];
  if (!what) throw new Error("Usage: node scripts/github/checks.mjs run | say");
  await what();
}
