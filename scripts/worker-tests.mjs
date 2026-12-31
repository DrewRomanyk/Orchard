import { execFileSync, spawnSync } from "node:child_process";
import { PROGRAMS, wrongPrograms } from "./programs.mjs";

const { packages } = JSON.parse(execFileSync("cargo", ["metadata", "--format-version=1", "--locked", "--no-deps"]));
const wrong = wrongPrograms(process.cwd(), packages, PROGRAMS);
if (wrong.length) throw new Error(wrong.join("\n"));

const left = PROGRAMS.filter(one => one.left), run = PROGRAMS.filter(one => !one.left);
console.log(`Rust tests inside Orchard, ${left.length} files left out`);
for (const { name, left: why } of left) console.log(`  ${name}: ${why}`);
const args = ["test", "--no-fail-fast", "--locked", "--workspace", "--all-features", "--lib", ...run.flatMap(({ name }) => ["--test", name])];
if (process.argv[2] === "--list") console.log("cargo " + args.join(" "));
else {
  const result = spawnSync("cargo", args, { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
