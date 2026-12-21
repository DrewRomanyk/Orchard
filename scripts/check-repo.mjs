import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const read = (path) => readFileSync(path, "utf8");
const pack = "packs/engineering";
const cases = JSON.parse(read(join(pack, "routing.json")));
const names = readdirSync(join(pack, "skills")).filter(n => !n.startsWith("."));
assert.deepEqual(names.sort(), Object.keys(cases).sort(), "Update the skill routing cases");
for (const name of names) {
  const path = join(pack, "skills", name, "SKILL.md");
  const doc = read(path).replaceAll("\r\n", "\n");
  const match = doc.match(/^---\nname: ([a-z0-9-]+)\ndescription: (".*")\n---\n([\s\S]+)$/);
  assert(match, path + " needs a name, quoted one-line trigger and instructions");
  assert.equal(match[1], name, path);
  const trigger = JSON.parse(match[2]);
  assert(trigger.startsWith("Use when ") && trigger.length <= 1024, path);
  assert(match[3].trim(), path);
  const {select, avoid} = cases[name];
  assert(select?.trim() && avoid?.trim() && select !== avoid, name + " needs distinct routing cases");
}

const metadata = JSON.parse(execFileSync("cargo", ["metadata", "--format-version=1", "--locked", "--no-deps"]));
const core = metadata.packages.find(p => p.name === "orchard-core");
assert.deepEqual(core.dependencies.filter(d => d.kind !== "dev"), [], "Keep core rules dependency-free");

const docs = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "*.md"], {encoding:"utf8"}).split("\0").filter(Boolean);
for (const path of docs) {
  for (const [, target] of read(path).matchAll(/\]\(([^)#\s]+)/g)) {
    if (!target.includes("://")) assert(existsSync(resolve(dirname(path),target)), path + " missing " + target);
  }
}
console.log(names.length + " skill manifests and routing pairs, core boundary and local documentation links checked");
