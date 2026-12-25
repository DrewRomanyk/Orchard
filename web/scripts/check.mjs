// Everything about the page that needs no browser: types, unit tests and the build. Without its
// packages it installs them from a store that was prepared before, and never from the network.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { install, prepared } from "./offline.mjs";

const web = fileURLToPath(new URL("../", import.meta.url));
const run = (command, ...args) => execFileSync(command, args, { cwd: web, stdio: "inherit" });

// The sandbox of a check allows no port, so a test that opens one is refused everywhere and not only there.
const NO_PORT = `data:text/javascript,import { Server } from "node:net";
  Server.prototype.listen = () => { throw new Error("A unit test opens no port, because the sandbox of a check allows none."); };`;

// The dots alone do not say how many tests there were.
const NUMBERS = `data:text/javascript,export default async function* (events) {
  for await (const { type, data } of events) if (type === "test:diagnostic") yield data.message + "\\n";
}`;

try {
  if (!existsSync(web + "node_modules/.modules.yaml")) {
    if (!prepared()) {
      console.error("The web packages are not installed. Run this once, then check again:\n\n  mise exec -- pnpm --dir web install --frozen-lockfile\n");
      console.error("Inside Orchard, docs/first-tasks/README.md says how to prepare them.");
      process.exit(1);
    }
    install();
  }
  run(process.execPath, "scripts/typecheck.mjs");
  const reporters = ["dot", NUMBERS].flatMap(name => ["--test-reporter", name, "--test-reporter-destination", "stdout"]);
  run(process.execPath, "--import", NO_PORT, "--test", ...reporters, "tests/unit/*.test.ts");
  run(process.execPath, "node_modules/vite/bin/vite.js", "build", "--logLevel", "warn");
} catch (error) {
  console.error(error.message);
  process.exit(error.status ?? 1);
}
