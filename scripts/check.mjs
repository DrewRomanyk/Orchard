import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const python = ["uv", "run", "--python", "3.13.12"];
const steps = [
  [process.execPath, "scripts/check-repo.mjs"],
  [...python, "--locked", "scripts/check-contracts.py"],
  [...python, "--no-project", "scripts/pack-engineering.py", "--check"],
  ["cargo", "fmt", "--all", "--", "--check"],
  ["cargo", "clippy", "--locked", "--workspace", "--all-targets", "--all-features", "--", "-D", "warnings", "-F", "unsafe-code"],
  ["cargo", "test", "--locked", "--workspace", "--all-features"],
];

for (const [command, ...args] of steps) {
  try {
    execFileSync(command, args, { cwd, stdio: "inherit" });
  } catch (error) {
    console.error(error.message);
    process.exit(error.status ?? 1);
  }
}
