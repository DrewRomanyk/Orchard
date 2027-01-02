// Offline replay of the job timestamps and step summaries in runs.json. No GitHub access.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const runs = JSON.parse(readFileSync(new URL("runs.json", import.meta.url), "utf8"));

export function finish(run, rust, host) {
  const last = Math.max(run.otherEnd, run.buildEnd + Math.max(...rust, ...host));
  return Math.max(last + run.resultTail, run.macEnd) + run.decisionTail;
}

// Assign whole repeat groups in reverse order of first-pass duration. Leave all other time on its original runner.
function pair(parts) {
  const repeats = parts.map(row => row[2]).sort((a, b) => b - a);
  return parts.toSorted((a, b) => a[1] - b[1]).map(([end, , old], i) => end - old + repeats[i]);
}

export function estimate(run) {
  const rust = pair(run.rust);
  // Only #756 repeated Host tests. Each part gets two of the ten plays per project.
  const perHost = run.host.reduce((sum, row) => sum + row[2], 0) / run.host.length;
  const host = run.host.map(([end, , old]) => end - old + perHost);
  const projected = finish(run, rust, host);
  return { pr: run.pr, measured: run.total, projected, saving: run.total - projected, rust: Math.max(...rust), host: Math.max(...host) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const run of runs) console.log(JSON.stringify(estimate(run), (_, v) => typeof v === "number" ? Math.round(v * 10) / 10 : v));
}
