// Plan reads only the times of the last successful push to the trunk. A pull request can never set another one's weights.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { TRUNK } from "../trunk.mjs";
import { logOf } from "./logs.mjs";

const PREFIX = "Seconds: ";

/** One line per test, inside the last job's block where GitHub takes no orders. */
export function measurements(told) {
  return told.flatMap(part => part.steps.flatMap(step => Object.entries(step.share?.times ?? {}).map(pair => PREFIX + JSON.stringify(pair)))).join("\n");
}

export function latest(ask) {
  const get = path => JSON.parse(ask(["api", `repos/{owner}/{repo}/actions/${path}`]));
  const [run] = get(`workflows/github.yml/runs?branch=${TRUNK}&event=push&status=success&per_page=1`).workflow_runs;
  if (run?.event !== "push" || run.head_branch !== TRUNK || run.conclusion !== "success") return {};
  const result = get(`runs/${run.id}/jobs?per_page=100`).jobs.find(job => job.name === "Result" && job.head_sha === run.head_sha && job.conclusion === "success");
  if (!result) return {};
  const times = new Map();
  for (const line of logOf(ask, result.id).split("\n")) {
    const text = line.slice(line.indexOf(" ") + 1);
    if (!text.startsWith(PREFIX)) continue;
    const [key, seconds] = JSON.parse(text.slice(PREFIX.length));
    if (typeof key === "string" && Number.isFinite(seconds) && seconds >= 0) times.set(key, Math.max(0.01, seconds));
  }
  return Object.fromEntries(times);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let times = {};
  try {
    times = latest(args => execFileSync("gh", args, { encoding: "utf8", timeout: 10_000, maxBuffer: 16 << 20, stdio: "pipe" }));
  } catch {
    console.log("No times could be read. All parts use weights.json.");
  }
  const folder = join(process.env.RUNNER_TEMP, "told");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "weights"), JSON.stringify(times));
  console.log(`The last whole check supplied ${Object.keys(times).length} times.`);
}
