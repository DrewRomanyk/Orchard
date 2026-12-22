// Everything about the page that needs no browser: types, unit tests and the build. Without its
// packages it installs them from a cache that was prepared before, and never from the network.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("../", import.meta.url));
const run = (command, ...args) => execFileSync(command, args, { cwd: web, stdio: "inherit" });

try {
  if (!existsSync(web + "node_modules/.package-lock.json")) {
    const prepared = process.env.XDG_CACHE_HOME && join(process.env.XDG_CACHE_HOME, "npm");
    if (!prepared || !existsSync(prepared)) {
      console.error("The web packages are not installed. Run this once, then check again:\n\n  mise exec -- npm ci --prefix web\n");
      console.error("Inside Orchard, docs/first-tasks/README.md says how to prepare them.");
      process.exit(1);
    }
    run("npm", "ci", "--offline", "--no-audit", "--no-fund", "--cache", prepared);
  }
  run(process.execPath, "scripts/typecheck.mjs");
  run(process.execPath, "--test", "--test-reporter=dot", "tests/unit/*.test.ts");
  run(process.execPath, "node_modules/vite/bin/vite.js", "build", "--logLevel", "warn");
} catch (error) {
  console.error(error.message);
  process.exit(error.status ?? 1);
}
