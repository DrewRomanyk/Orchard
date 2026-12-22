// Each item is one local branch the requested commit builds on: { name, input: null }.
// Reads the repository in the working directory. Never fetches or changes anything.
// Orchard does not run this yet. It waits for a connector that takes its reports.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const { revision, items } = JSON.parse(readFileSync(0, "utf8"));
const say = (line) => console.log(JSON.stringify(line));
const READ_ONLY = "--no-optional-locks";
const git = (...args) => execFileSync("git", [READ_ONLY, ...args], { encoding: "utf8" }).trim();

function tip(branch) {
  const ref = `refs/heads/${branch}`;
  // Refuses a name such as ../HEAD, which would lead out of the branches.
  git("check-ref-format", ref);
  // Needs git 2.43. Exits with 2 for a missing branch and with 1 if it cannot tell.
  const found = spawnSync("git", [READ_ONLY, "show-ref", "--exists", ref]);
  if (found.status === 2) return null;
  return git("rev-parse", "--verify", `${ref}^{commit}`);
}

git("rev-parse", "--verify", `${revision}^{commit}`);
for (const { name } of items) {
  const base = tip(name);
  if (!base) {
    say({ about: name, kind: "base_missing", value: "This branch does not exist here." });
    continue;
  }
  const ahead = Number(git("rev-list", "--count", `${revision}..${base}`));
  if (ahead > 0) {
    say({ about: name, kind: "base_moved", value: `${base} has ${ahead} commits that are not in ${revision}.` });
  }
}
say({ done: true });
