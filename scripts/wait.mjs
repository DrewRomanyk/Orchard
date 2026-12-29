// Waits until a check or a run at GitHub has ended, and says in one line how. It asks GitHub nearly nothing, whoever else waits for the same.
//
//   node scripts/wait.mjs pull 134           the quick check of a pull request, at its last commit, also if somebody pushes meanwhile
//   node scripts/wait.mjs run 52511447722    a run, by the number in its address
//
// Start it in the background and go on. It ends with 0 if that passed, 1 if it failed, 2 if it was asked for something wrong, and 3 without
// a result, also if nobody checks the pull request. T3 Code's agents watch a pull request instead, which needs no process that waits.
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { askerOf, patientOf } from "./github/asks.mjs";
import { plain } from "./github/logs.mjs";

const [kind, number, ...more] = process.argv.slice(2);
const end = (code, text) => { console.log(plain(text)); process.exitCode = code; };

const EVERY = 30_000;
/** After a push or a label GitHub needs a moment until a check begins. After so many looks none will. */
const MOMENT = 10;
/** The workflows that check a commit. Their mark can be green although nobody checked anything, so only the status counts that one leaves at the commit. */
const isCheck = run => /^\.github\/workflows\/(check|github)\.yml$/.test(run.path);
/** What such a status says, or nothing while it is open. */
const ended = (at, { state, description, target_url } = {}) => ({ success: [0, `${at}: ${description}`], failure: [1, `${at}: ${description}\n${target_url ?? ""}`], error: [3, `${at}: ${description}`] }[state]);
const statusesOf = (get, commit) => get(`repos/{owner}/{repo}/commits/${commit}/statuses?per_page=100`);

let told, without = 0;
/** How the check of a pull request ended, or nothing while one runs. */
function ofPull(get) {
  const { state, merged, mergeable, draft, labels = [], head: { sha } } = get(`repos/{owner}/{repo}/pulls/${number}`), at = `#${number} at ${sha.slice(0, 7)}`;
  if (state !== "open") return [3, `#${number} is ${merged ? "merged" : "closed"}, so nobody checks it any more.`];
  // Before the status, because a run writes that before it ends.
  const isRunning = get(`repos/{owner}/{repo}/actions/runs?head_sha=${sha}&per_page=100`).workflow_runs.some(run => isCheck(run) && run.status !== "completed");
  const last = statusesOf(get, sha).find(one => one.context === "Linux"), its = ended(at, last);
  if (told !== sha || isRunning) without = 0;
  told = sha;
  // One that was asked for once more has not ended, although what the one before said still stands there until it has a computer.
  if (isRunning) return undefined;
  if (its) return its;
  if (mergeable === false) return [3, `NO RESULT: ${at} has a conflict, and then GitHub starts no check.`];
  // GitHub skips the check of such a one, so none ever begins, see github.yml.
  if (draft && !labels.some(one => one.name === "check")) return [3, `NO RESULT: ${at} is a draft without the label "check", so nobody checks it.${last ? ` The last check said: ${last.description}` : ""}`];
  if (without++ < MOMENT) return undefined;
  return [3, last ? `NO RESULT: no check of ${at} runs any more. The last one said: ${last.description}` : `NO RESULT: nobody checks ${at}.`];
}
function ofRun(get) {
  const run = get(`repos/{owner}/{repo}/actions/runs/${number}`), { status, conclusion, name, path, head_sha: commit, html_url: page } = run;
  if (status !== "completed") return undefined;
  // An earlier attempt of the same run left its status there too.
  const isItsOwn = one => new RegExp(`/actions/runs/${number}(/|$)`).test(one.target_url) && !(Date.parse(one.created_at) < Date.parse(run.run_started_at));
  if (isCheck(run)) return ended(`${name} at ${commit.slice(0, 7)}`, statusesOf(get, commit).find(isItsOwn)) ?? [3, `NO RESULT: this run of "${name}" left none at ${commit.slice(0, 7)}.\n${page}`];
  // try.yml is green too if a test failed.
  if (path === ".github/workflows/try.yml") return [3, `The try ended. Only its log says how: "gh run view ${number} --log", and there the line with TRIED.\n${page}`];
  return [{ success: 0, failure: 1 }[conclusion] ?? 3, `${name} ended with "${conclusion}".\n${page}`];
}

const look = { pull: ofPull, run: ofRun }[kind];
if (!look || !/^\d{1,15}$/.test(number ?? "") || more.length > 0) end(2, "Usage: node scripts/wait.mjs pull <number> | run <number in its address>");
else {
  const run = (command, words) => execFileSync(command, words, { cwd: fileURLToPath(new URL("../", import.meta.url)), encoding: "utf8", timeout: 60_000, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
  try {
    const hub = patientOf(askerOf(words => run("gh", words), join(homedir(), ".cache/orchard/tries/asked"), run("git", ["config", "--default", "", "--get", "remote.origin.url"]).trim()), { every: EVERY });
    const looks = maxAge => hub.answered(asker => look(path => asker.get(path, { maxAge })));
    for (;;) {
      // What another script heard is enough to go on waiting, and not to say how it ended.
      const its = await looks(EVERY) && await looks(0);
      if (its) {
        end(...its);
        break;
      }
      await hub.untilNext();
    }
  } catch (error) {
    end(3, `NO RESULT, because GitHub did not answer: ${error.stderr?.trim() || error.message}`);
  }
}
