import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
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
  [process.execPath, "web/scripts/typecheck.mjs"],
  [process.execPath, "--test", "--test-reporter=dot", "web/tests/unit/*.test.ts"],
  [process.execPath, "web/node_modules/vite/bin/vite.js", "build", "web", "--logLevel", "warn"],
];

const lock = "web/node_modules/.package-lock.json";
if (!existsSync(new URL("../" + lock, import.meta.url))) {
  console.error("The web packages are not installed. Run this once, then check again:\n\n  mise exec -- npm ci --prefix web\n");
  process.exit(1);
}

for (const [command, ...args] of steps) {
  try {
    execFileSync(command, args, { cwd, stdio: "inherit" });
  } catch (error) {
    console.error(error.message);
    process.exit(error.status ?? 1);
  }
}
