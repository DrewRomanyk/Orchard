// Only the review job, on the trusted base, may supply credits. The result job checks them against the
// ordinary run. A green dispatch alone says nothing about its tests.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { keyOfPage, testsInReport } from "../budget.mjs";
import { TRUNK } from "../trunk.mjs";
import { logOf } from "./logs.mjs";

export const digest = key => createHash("sha256").update(key).digest("hex");
// A serial group has to stay together even when a try covered just one member.
export function remainingPages(all, verified, keyOf, groupOf) {
  const needed = new Set(all.filter(item => !verified.has(digest(keyOf(item)))).map(groupOf));
  return all.filter(item => needed.has(groupOf(item)));
}

const clean = end => end.is === "tried" && end.code === 0 && end.failed === 0 && end.skipped === 0 && end.isNothing === false
  && end.notTriedCount === 0 && end.more === 0 && [end.unmet, end.notTried, end.tests].every(one => Array.isArray(one) && !one.length);

export function evidence(commit, { times, kind }, end, report) {
  if (times !== 20 || !clean(end)) return;
  let ran;
  if (kind === "rust") {
    const { share } = report;
    if (report.isWhole !== true || share.late.length || share.untried.length || new Set(share.all).size !== share.all.length
      || share.all.some(key => !share.ran.includes(key)) || share.ran.some(key => !share.all.includes(key))) return;
    ran = share.ran;
  } else if (kind === "page" || kind === "host") {
    const bad = suite => suite.specs?.some(spec => spec.tests.some(test => test.status !== "expected" || test.expectedStatus !== "passed"
      || test.results.length !== 1 || test.results[0].status !== "passed" || test.results[0].retry !== 0)) || suite.suites?.some(bad);
    if (report.suites.some(bad)) return;
    ran = testsInReport(process.cwd(), report).map(keyOfPage);
  } else return;
  const counts = Map.groupBy(ran, key => key);
  if (!ran.length || end.passed !== ran.length || [...counts.values()].some(group => group.length !== times)) return;
  return { commit, times, keys: [...counts.keys()].map(digest) };
}

const validKey = key => typeof key === "string" && /^[a-f0-9]{64}$/.test(key);
const successful = one => one.status === "completed" && one.conclusion === "success";
export function verified({ judge, head, commit, repository, git, runs, jobs, log }) {
  const tree = git("rev-parse", commit + "^{tree}");
  if (!/^[a-f0-9]{40}$/.test(tree) || git("rev-parse", head + "^{tree}") !== tree) return;
  const found = [];
  for (const run of runs.filter(one => one.display_title?.startsWith("Try " + head + " in place ")).slice(0, 6)) {
    if (!successful(run) || run.repository?.full_name !== repository || run.event !== "workflow_dispatch" || run.head_branch !== TRUNK
      || run.head_sha !== judge || run.path !== ".github/workflows/try.yml" || run.run_attempt !== 1 || !Number.isSafeInteger(run.id)) continue;
    const [job, other] = jobs(run.id);
    if (!job || other || job.run_id !== run.id || !Number.isSafeInteger(job.id) || job.head_sha !== judge || job.name !== "Try, which is no check"
      || !successful(job) || !["Fetch", "Tools", "Try"].every(name => job.steps.some(step => step.name === name && step.conclusion === "success"))) continue;
    // Refuse ambiguity even if a test printed a convincing result before the wrapper finished.
    const lines = log(job.id).split("\n").map(line => line.replace(/^\S+Z /, "")).filter(line => line.startsWith("TRIED "));
    if (lines.length !== 1) continue;
    let end;
    try { end = JSON.parse(lines[0].slice(6)); } catch { continue; }
    const proof = end?.proof;
    if (proof?.commit !== head || proof.times !== 20 || !clean(end) || !Array.isArray(proof.keys) || !proof.keys.length
      || end.passed !== 20 * proof.keys.length || new Set(proof.keys).size !== proof.keys.length || !proof.keys.every(validKey)) continue;
    found.push({ id: run.id, keys: proof.keys });
  }
  if (found.length) return { commit, tree, runs: found };
}

export function credits(proof, commit, tree) {
  if (!proof || proof.commit !== commit || proof.tree !== tree || !Array.isArray(proof.runs)
    || !proof.runs.every(run => Number.isSafeInteger(run?.id) && Array.isArray(run.keys) && run.keys.every(validKey))) return [];
  return proof.runs.flatMap(run => run.keys);
}
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
export function forGroup(env) {
  if (env.GITHUB_EVENT_NAME !== "merge_group" || !env.REPETITIONS) return [];
  try { return credits(JSON.parse(env.REPETITIONS), env.SHA, git("rev-parse", env.SHA + "^{tree}")); }
  catch { return []; }
}

function review({ judge, links }) {
  const { head, commit } = links.at(-1), repository = process.env.GITHUB_REPOSITORY;
  // A change of the tools, workflow or build settings needs its own repeats.
  if (git("rev-parse", "HEAD") !== judge || git("diff", "--name-only", judge, commit, "--", "scripts", ".github", ".config", ".cargo",
    ".mise*", "mise*", ".tool-versions", ".npmrc", "web/scripts", "web/package.json", "web/*config*", "*Cargo.toml", "*build.rs")) return;
  const until = Date.now() + 25_000;
  const ask = args => {
    const timeout = until - Date.now();
    if (timeout <= 0) throw new Error("Time is up.");
    return execFileSync("gh", args, { timeout, encoding: "utf8", maxBuffer: 1 << 24, stdio: ["ignore", "pipe", "pipe"] });
  };
  const get = path => JSON.parse(ask(["api", "repos/" + repository + "/actions/" + path]));
  const runs = get("workflows/try.yml/runs?event=workflow_dispatch&per_page=100").workflow_runs;
  const proof = verified({ judge, commit, head, git, repository, runs, jobs: id => get("runs/" + id + "/attempts/1/jobs").jobs, log: id => logOf(ask, id) });
  if (!proof || JSON.stringify(proof).length > 48000) return;
  console.log("Twenty passes on this tree in runs " + proof.runs.map(one => one.id).join(", "));
  appendFileSync(process.env.GITHUB_OUTPUT, "proof=" + JSON.stringify(proof) + "\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { review(JSON.parse(process.env.CHAIN)); }
  catch { console.log("Could not verify earlier repeats. Repeat here."); }
}
