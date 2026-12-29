// Compares by name what the two whole runs of a commit of `main` played: one on the owner's computer, one on GitHub's.
//   node scripts/github/names.mjs <commit>
//
// Both leave a line for each test in the log of their job. This puts them into a file for each run, and says what stands in
// only one of them. It ends with 1 if there is something, also if a step named fewer tests than it counted.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { logOf } from "./logs.mjs";
import { AT_GITHUB, lastLinux, ONLY_AT_GITHUB, onlyIn, TEST, WHOLES } from "../what-ran.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url)), folder = join(root, "target/names"), [commit, ...more] = process.argv.slice(2);
if (!/^[0-9a-f]{40}$/.test(commit ?? "") || more.length > 0) {
  console.error("Usage: node scripts/github/names.mjs <the whole ID of a commit of main>");
  process.exit(2);
}
const gh = words => execFileSync("gh", words, { cwd: root, encoding: "utf8", maxBuffer: 2 ** 28, timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] });
const ask = what => gh(["api", `repos/{owner}/{repo}/${what}`]);
const statuses = JSON.parse(ask(`commits/${commit}/statuses?per_page=100`));
const runs = WHOLES.map((context) => {
  const its = lastLinux(statuses, context), [, id, attempt] = /\/actions\/runs\/(\d+)(\/attempts\/\d+)?$/.exec(its?.target_url ?? "") ?? [];
  if (!id) throw new Error(`"${context}" has no result at this commit.`);
  const job = JSON.parse(ask(`actions/runs/${id}${attempt ?? ""}/jobs?per_page=100`)).jobs.find(({ name }) => ["Check", "Result"].includes(name));
  const tests = logOf(gh, job.id).split("\n").flatMap(line => /^\S+ (.*?)\r?$/.exec(line)?.[1].startsWith(TEST) ? [line.trimEnd().slice(line.indexOf(TEST) + TEST.length)] : []);
  if (tests.length === 0) throw new Error(`The log of "${context}" names no test. Runs from before 2026-12-29 name none.`);
  const file = join(folder, `${commit.slice(0, 9)}-${context.replaceAll(" ", "-")}.txt`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, `${tests.join("\n")}\n`);
  console.log(`${context}: ${its.description}\n  ${file}`);
  return { context, tests };
});
for (const [one, other] of [runs, runs.toReversed()]) {
  const all = onlyIn(one.tests, other.tests), isIts = test => one.context === AT_GITHUB && test.split("  ")[1] === ONLY_AT_GITHUB, only = all.filter(test => !isIts(test));
  if (only.length < all.length) console.log(`\n${all.length - only.length} of "${ONLY_AT_GITHUB}", which no other computer plays, do not count here.`);
  console.log(`\nOnly in "${one.context}": ${only.length}${only.map(test => `\n  ${test}`).join("")}`);
  if (only.length > 0) process.exitCode = 1;
}
const unnamed = [...new Set(runs.flatMap(({ tests }) => tests.filter(test => /^\d+ of \d+ named /.test(test))))];
if (unnamed.length > 0) {
  console.log(`\nNot all named, so nothing is sure about these steps:${unnamed.map(test => `\n  ${test}`).join("")}`);
  process.exitCode = 1;
}
