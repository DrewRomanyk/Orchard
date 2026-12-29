// What the workflow .github/workflows/check.yml runs on the owner's computer, once it has the commit:
//
//   node scripts/github/checks.mjs run    checks this copy in the lane and puts down how that ended
//   node scripts/github/checks.mjs say    says so at the commit, and ends well only if it passed
//
// `say` is a step of its own, because it also runs after somebody cut the first one. Then nothing was put down, and that
// is no result. Only a check that says of each of its steps that it passed has passed.
import { execFile, execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { keep, onOneLine, say as sayKept } from "../failed-pages.mjs";
import { NO_RESULT, REPLACED } from "../lane.mjs";
import { CHANCE, overdue, readIssues } from "../chance-issues.mjs";
import { AREAS, saidStrict } from "../strict.mjs";
import { ORIGINS, TRUNK } from "../trunk.mjs";
import { GUARDED, hidden, last, NEEDS_NO_TEST, ONLY_BY_CHANCE, QUICK, read, REPEATED, TEST, testsIn, whyFailed } from "../what-ran.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
/** Each checkout builds some 6 GB, and cargo never throws away what is old. */
const MOST_BUILT = 20;
const FULL = 73;

/** With what a change is compared: the branch that it goes into, which can be another than the scripts of the change itself mean. The workflow starts for no other than these two. */
const basisOf = event => ["next", "main"].includes(event.pull_request?.base?.ref) ? `refs/remotes/origin/${event.pull_request.base.ref}` : ORIGINS;
/** What runs for a push of `main` and for a pull request, which gets the quick check. A name of a branch is only ever one argument of a program, and of the text only the known words of strict.mjs go into one. */
export function choose(event) {
  const branch = event.pull_request?.head.ref ?? TRUNK, base = basisOf(event);
  if (!event.pull_request) return { branch, runs: "the whole", flags: ["--browser"], leaves: true };
  const strict = saidStrict(event.pull_request.body);
  return { branch, runs: QUICK, flags: ["--quick", base, "--browser", ...(strict.length > 0 ? ["--strict", strict.join(",")] : [])] };
}

const cut = (text, most) => text.length <= most ? text : `${text.slice(0, most)}…`;
const NONE = "No result";

/** How a check ended, from its exit code and its output. `state` is what GitHub calls it: success, failure, or error for no result. */
export function judge({ code, log, runs }) {
  const none = why => ({ state: "error", title: `${NONE}: ${why}`, text: last(log) });
  if (code === REPLACED) return none("a newer check of this branch took its place");
  if (code === FULL) return none("the disk is too full");
  if (code === NO_RESULT || code === null || code > 128) return none("it was stopped, cut or could not start");
  const { steps, ran, minutes, passed, failed, skipped, leftOut, verdict } = read(log);
  // A test that prints the same words stands above this.
  const result = log.slice(Math.max(0, log.lastIndexOf("\nWhat ran: ")));
  const wrong = steps.filter(one => one.is === "FAIL"), notRun = steps.filter(one => one.is === "not run").map(one => one.name);
  const left = [steps.length > 0 && `How long each step took:\n${steps.map(({ is, took, name }) => `${is.padEnd(7)} ${took.padStart(9)}  ${name}`).join("\n")}`, ...result.match(new RegExp("^(Repeated: |All that guards |No test is needed ).+$", "gm")) ?? [], leftOut && `Left out here:\n${leftOut}`].filter(Boolean).join("\n\n");
  // No tests at all are right only if the quick check says so itself, and names as many steps as are here. Otherwise it lost what they said.
  const needsNone = runs === QUICK && steps.length > 0 && passed + skipped === 0 && Number(NEEDS_NO_TEST.exec(result)?.[1]) === steps.length;
  if (code === 0 && ran === runs && (passed > 0 || needsNone) && failed === 0 && steps.every(one => one.is === "pass")) {
    const mac = /^ +The Mac's part, which this change needs/m.test(leftOut) ? "The Mac's part matters here" : "Without the Mac's part", tests = needsNone ? "0 tests, because this change needs none" : `${passed} tests, ${skipped} skipped, in ${minutes} min`;
    if (runs !== QUICK) return { state: "success", title: `Passed ${runs}: ${tests}. ${mac}`, text: left };
    // `hasRepeated` and `coveredBy` read these words up to the colon.
    const [, repeated, brought] = REPEATED.exec(result) ?? [];
    const guarded = GUARDED.exec(result)?.[1].split(", ").filter(one => AREAS.includes(one)) ?? [];
    return { state: "success", title: `Passed ${runs}${guarded.length > 0 ? `, all of ${guarded.join(", ")}` : ""}${repeated !== brought ? `, repeated ${repeated} of ${brought}` : ""}: ${tests}. ${mac}`, text: left };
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
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

async function run() {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8")), chosen = choose(event);
  const { branch, runs, flags, leaves } = chosen, { SHA: commit } = process.env, target = join(root, "target");
  if (git("rev-parse", "HEAD") !== commit) throw new Error("This copy is not at the commit to check.");
  if (existsSync(target) && Number(execFileSync("du", ["-s", "--block-size=1G", target], { encoding: "utf8" }).split("\t")[0]) > MOST_BUILT) rmSync(target, { recursive: true });
  const own = mkdtempSync(join(tmpdir(), "orchard-from-github-")), log = join(process.env.RUNNER_TEMP, "../last-check.log"), result = join(own, "result.json");
  // Not in the folder that the runner empties at the end, and only ever one.
  writeFileSync(log, "");
  // The lane takes away what GitHub adds, and with it the names that begin like that.
  const env = { ...process.env, ORCHARD_CHECK_LOG: log, TMPDIR: own,
    // Otherwise the page tests look for a browser in node_modules, where there is none.
    PLAYWRIGHT_BROWSERS_PATH: join(homedir(), ".cache/ms-playwright") };
  const command = ["scripts/lane.mjs", "--with-input", "--branch", branch, "--commit", commit, "--", "sh", "-c",
    `{ mise exec -- pnpm --dir web install --frozen-lockfile && mise exec -- pnpm --dir web exec playwright install chromium && mise exec -- node scripts/check.mjs --verbose "$@"; } >> "$ORCHARD_CHECK_LOG" 2>&1`,
    "check", ...flags, ...(leaves ? ["--write", result] : [])];
  // The lane ends with whoever holds its input.
  const child = spawn(process.execPath, command, { cwd: root, env, stdio: ["pipe", "pipe", "inherit"] });
  let isStopped = false;
  child.stdout.pipe(process.stdout);
  const stop = () => {
    isStopped = true;
    child.kill("SIGTERM");
  };
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, stop);
  // Long before the end somebody can read what failed first. This process ends only after gh does, so the result comes later.
  let told = "";
  const tells = setInterval(() => {
    const now = soFar(readFileSync(log, "utf8"));
    if (!now || now === told) return;
    told = now;
    execFile("gh", ["api", `repos/${process.env.GITHUB_REPOSITORY}/statuses/${commit}`, "--silent", "-f", "context=Linux", "-f", "state=pending", "-f", `description=${now}`], { timeout: 60_000 }, () => {});
  }, 5000);
  const code = await new Promise((done, failed) => child.on("error", failed).on("close", done));
  clearInterval(tells);
  if (!isStopped) {
    const its = { commit, base: git("merge-base", basisOf(event), "HEAD"), ...judge({ code, log: readFileSync(log, "utf8"), runs }),
      tests: leaves ? testsIn(readFileSync(log, "utf8")) : [],
      again: leaves && existsSync(result) ? JSON.parse(readFileSync(result, "utf8")).again.filter(one => one.is === "held") : [] };
    writeFileSync(outcome(), JSON.stringify(its));
    // The result stands before anything is copied, because that can be cut or fill the disk.
    try {
      writeFileSync(`${outcome()}.kept`, JSON.stringify({ commit, kept: onOneLine(keepFailed(commit)) }));
    } catch (error) {
      console.log(`Nobody could write down where the pictures of failed page tests are: ${error.message}`);
    }
  }
  // Last, because nothing here says how the check ended. Tests leave folders that nobody may open. Only folders, because
  // a file can have a second name elsewhere. before-job.sh takes what still stays.
  execFileSync("sh", ["-c", 'find "$1" -type d ! -perm -700 -exec chmod u+rwx {} \\;; rm -rf "$1" || true', "sh", own], { stdio: "inherit" });
}

/** Keeps what failed page tests left, beside the log, and says where. Also if all of them passed in the tries. Whatever goes wrong here changes nothing of the result. */
function keepFailed(commit) {
  try {
    const home = join(process.env.RUNNER_TEMP, "../failed-pages"), its = keep(join(root, "web/test-results"), home, { commit, run: `${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}` });
    return sayKept(its, `the folder ${join(home, its.name)} on the computer that ran this`);
  } catch (error) {
    return `What failed page tests left could not be kept: ${error.message}`;
  }
}

/** What `run` wrote down of them. On a full disk that is empty, and the result does not wait for it. */
function keptOf(commit) {
  try {
    const about = JSON.parse(readFileSync(`${outcome()}.kept`, "utf8"));
    return about.commit === commit && about.kept;
  } catch {
    return undefined;
  }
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

function say() {
  const { SHA: commit, GITHUB_REPOSITORY: repository, GITHUB_SERVER_URL: server, GITHUB_RUN_ID: id } = process.env;
  const put = existsSync(outcome()) ? JSON.parse(readFileSync(outcome(), "utf8")) : {};
  const { state, title, text = "", base, again = [], tests = [] } = put.commit === commit ? put : { state: "error", title: `${NONE}: it was stopped or cut before its end` };
  const kept = keptOf(commit);
  const page = `${server}/${repository}/actions/runs/${id}`;
  execFileSync("gh", ["api", `repos/${repository}/statuses/${commit}`, "--silent", "-f", "context=Linux", "-f", `state=${state}`, "-f", `description=${cut(title, 139)}`, "-f", `target_url=${page}`], { stdio: "inherit", timeout: 60_000 });
  // merge.mjs reads that, once somebody who may open an issue asks it to.
  if (again.length > 0) execFileSync("gh", ["api", `repos/${repository}/check-runs`, "--silent", "-f", `name=${CHANCE}`, "-f", `head_sha=${commit}`, "-f", "conclusion=neutral",
    "-f", `output[title]=${again.length} failed and then passed each time`, "-f", `output[summary]=node scripts/merge.mjs chance ${commit}`, "-f", `output[text]=What it reads:\n\n${hidden(again.map(one => ({ ...one, by: "Linux" })), "again")}`], { stdio: "inherit", timeout: 60_000 });
  const clean = [`${title}.`, `Commit ${commit.slice(0, 7)}${base ? `, which left its base at ${base.slice(0, 7)}` : ""}.`, "", ...(kept ? [kept, ""] : []), cut(text, 30_000), ...late()].join("\n").replaceAll(homedir(), "~").trimEnd();
  // What a test says could look like an order to the runner. Until it hears this word, it takes none.
  const word = crypto.randomUUID();
  console.log(`::stop-commands::${word}\n${clean}${tests.map(one => `\n${TEST}${one}`).join("")}\n::${word}::`);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `~~~~~~~~\n${clean.replaceAll("~~~~~~~~", "~~~~~~~")}\n~~~~~~~~\n`);
  if (state !== "success") process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const what = { run, say }[process.argv[2]];
  if (!what) throw new Error("Usage: node scripts/github/checks.mjs run | say");
  await what();
}
