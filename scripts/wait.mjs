// Waits until a check or a run at GitHub has ended, and says in one line how. It asks GitHub nearly nothing, whoever else waits for the same.
//
//   node scripts/wait.mjs pull 134           the quick check of a pull request, at its last commit, also if somebody pushes meanwhile
//   node scripts/wait.mjs run 52511447722    a run, by the number in its address
//
// Start it in the background and go on. It ends with 0 if that passed, 1 if it failed, 2 if it was asked for something wrong, and 3 without
// a result. T3 Code's agents watch a pull request instead, which needs no process that waits.
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { askerOf, patientOf } from "./github/asks.mjs";
import { plain } from "./github/logs.mjs";

const [kind, number, ...more] = process.argv.slice(2);
const end = (code, text) => { console.log(plain(text)); process.exitCode = code; };

let told;
/** How the check of a pull request ended, or nothing while nobody knows. */
async function ofPull(get) {
  const { state, merged, head: { sha } } = await get(`repos/{owner}/{repo}/pulls/${number}`), at = `#${number} at ${sha.slice(0, 7)}`;
  if (state !== "open") return [3, `#${number} is ${merged ? "merged" : "closed"}, so nobody checks it any more.`];
  // The newest one, because a check that began once more has not ended.
  const last = (await get(`repos/{owner}/{repo}/commits/${sha}/statuses?per_page=100`)).find(one => one.context === "Linux");
  if (!last && told !== sha) console.log(`Nobody checks ${at} yet. Is it a draft?`);
  told = sha;
  return { success: [0, `${at}: ${last?.description}`], failure: [1, `${at}: ${last?.description}\n${last?.target_url ?? ""}`], error: [3, `${at}: ${last?.description}`] }[last?.state];
}
async function ofRun(get) {
  const { status, conclusion, name, html_url } = await get(`repos/{owner}/{repo}/actions/runs/${number}`);
  if (status !== "completed") return undefined;
  return [{ success: 0, failure: 1 }[conclusion] ?? 3, `${name} ended with "${conclusion}".\n${html_url}`];
}

const look = { pull: ofPull, run: ofRun }[kind];
if (!look || !/^\d{1,15}$/.test(number ?? "") || more.length > 0) end(2, "Usage: node scripts/wait.mjs pull <number> | run <number in its address>");
else {
  const gh = words => execFileSync("gh", words, { cwd: fileURLToPath(new URL("../", import.meta.url)), encoding: "utf8", timeout: 60_000, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
  const hub = patientOf(askerOf(gh, join(homedir(), ".cache/orchard/tries/asked")), { every: 30_000 });
  try {
    for (;;) {
      const its = await look(path => hub.answered(asker => asker.get(path, { isShared: true })));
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
