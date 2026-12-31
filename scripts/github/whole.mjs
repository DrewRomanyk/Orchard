// The workflow and the local command both ask. The workflow checks the parents before anything of the branch runs.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ALONE, BEHIND, EACH, isGroup, LINUX, MACS, PLACES, slots, WHOLES } from "../places.mjs";
import { TRUNK } from "../trunk.mjs";

export const FLOW = ".github/workflows/whole.yml";
const live = (runs, name) => runs.filter(one => one.path === name && one.status !== "completed");
export function placeFor(runs, mac, requested) {
  const whole = live(runs, FLOW), places = slots(WHOLES);
  // All Mac tries take the same slot. Two requests sent together cannot both occupy Macs.
  if (!mac) places.reverse();
  const free = places.find(slot => (!requested || requested === slot) && (!mac || slot === "1") && !whole.some(run => run.display_title.endsWith("place " + slot)));
  if (!free || whole.length >= WHOLES || mac && live(runs, ".github/workflows/mac.yml").length) return;
  // Count a group at full size even before its jobs appear.
  const spare = PLACES - MACS - runs.filter(isGroup).length * LINUX - live(runs, ".github/workflows/try.yml").length - (whole.length + 1) * EACH;
  if (spare < 0 || live(runs, ".github/workflows/github.yml").some(run => run.event !== "merge_group")) return;
  return free;
}

export function request(number, get) {
  if (!/^[1-9]\d*$/.test(number)) throw new Error("Name one pull request.");
  const pull = get("pulls/" + number);
  if (pull.state !== "open" || pull.base.ref !== TRUNK || !pull.base.repo.id || pull.head.repo?.id !== pull.base.repo.id)
    throw new Error("Only an open pull request from this repository into " + TRUNK + " can run.");
  if (!pull.user?.login || !["admin", "write"].includes(get("collaborators/" + encodeURIComponent(pull.user.login) + "/permission").permission))
    throw new Error("The author needs write access.");
  if (pull.mergeable === false) throw new Error("The change conflicts with " + TRUNK + ".");
  if (!get("rules/branches/" + TRUNK).some(rule => rule.type === "merge_queue")) throw new Error("The merge queue is off.");
  if (!/^[0-9a-f]{40}$/.test(pull.head.sha)) throw new Error("No commit for this pull request.");
  return pull.head.sha;
}

const run = (command, ...args) => execFileSync(command, args, { encoding: "utf8", timeout: 60_000, maxBuffer: 1 << 26 }).trim();
const api = path => JSON.parse(run("gh", "api", "repos/" + process.env.GITHUB_REPOSITORY + "/" + path));
// GitHub can leave refs/pull/N/merge at an earlier main. Every job makes the same unpublished commit.
export function merge(base, head, cwd = process.cwd()) {
  if (![base, head].every(one => /^[a-f0-9]{40}$/.test(one))) throw new Error("Two commit IDs are required.");
  const git = (...args) => execFileSync("git", args, { cwd, timeout: 60_000, encoding: "utf8" }).trim();
  const tree = git("merge-tree", "--write-tree", base, head);
  const date = git("show", "-s", "--format=%cI", base);
  const env = { ...process.env };
  for (const who of ["AUTHOR", "COMMITTER"]) {
    env[`GIT_${who}_NAME`] = "Orchard";
    env[`GIT_${who}_EMAIL`] = "try@example.invalid";
    env[`GIT_${who}_DATE`] = date;
  }
  return execFileSync("git", ["commit-tree", tree, "-p", base, "-p", head, "-m", "Whole try"], { cwd, env, timeout: 60_000, encoding: "utf8" }).trim();
}

export function joined(number, head, base, get, cwd) {
  if (request(number, get) !== head || get("commits/" + TRUNK).sha !== base) throw new Error("The head or base moved. Ask again.");
  return merge(base, head, cwd);
}

export function macBusy(get) {
  const { workflow_runs: runs } = get("actions/workflows/queue.yml/runs?event=merge_group&per_page=100");
  return runs.filter(run => run.status !== "completed").some(run => get("actions/runs/" + run.id + "/jobs?per_page=100").jobs.some(job =>
    /^Group on Mac( again)?( \/|$)/.test(job.name) && job.status !== "completed"));
}

export function summary(linux, mac) {
  const rows = [linux, ...(mac ? [mac] : [])];
  const code = rows.some(one => one.state === "failure") ? 1 : rows.every(one => one.state === "success") ? 0 : 3;
  return { code, lines: rows.map(one => String(one.title ?? one.says).replaceAll(/[\r\n\u2028\u2029]/g, " ").slice(0, 400)) };
}

async function report() {
  const { queueResult } = await import("./parts.mjs"), { reports, result } = await import("./mac.mjs");
  const { SHA: commit, BASE: base, RUNNER_TEMP: temp, MAC: mac } = process.env;
  const folder = temp + "/told/", read = name => JSON.parse(readFileSync(folder + name, "utf8"));
  const plan = read("plan.json"), told = readdirSync(folder).filter(name => name !== "plan.json" && name.endsWith(".json")).map(read);
  const linux = queueResult({ plan, told, commit, base, division: process.env.DIVISION, seconds: (Date.now() - plan.began) / 1000 });
  const answer = summary(linux, mac === "true" && result(reports(temp + "/mac")));
  console.log("WHOLE " + JSON.stringify({ commit, ...answer }));
  process.exitCode = answer.code;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { NUMBER, HEAD, GITHUB_SHA, GITHUB_OUTPUT, GITHUB_RUN_ID, PLACE, MAC } = process.env;
  switch (process.argv[2]) {
    case "joined": {
      const runs = api("actions/runs?per_page=100&exclude_pull_requests=true").workflow_runs.filter(run => String(run.id) !== GITHUB_RUN_ID);
      if (!placeFor(runs, MAC === "true", PLACE) || MAC === "true" && macBusy(api)) throw new Error("The places are taken.");
      appendFileSync(GITHUB_OUTPUT, "aloneLimit=" + ALONE + "\nbehindLimit=" + BEHIND + "\nsha=" + joined(NUMBER, HEAD, GITHUB_SHA, api) + "\n");
      break;
    }
    case "copy":
      if (merge(GITHUB_SHA, HEAD) !== process.env.SHA) throw new Error("The merge differs from the plan.");
      break;
    case "free": if (macBusy(api)) throw new Error("The merge queue needs the Macs."); break;
    case "report": await report(); break;
    default: throw new Error("Name joined, free or report.");
  }
}
