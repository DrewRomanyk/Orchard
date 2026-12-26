import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";

const PREPARE = fileURLToPath(new URL("../../../target/debug/examples/prepare", import.meta.url));

/** Makes the folder for the prepared data of this run, and returns what removes it. */
export default function setup(): () => void {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "orchard-prepared-")));
  process.env.ORCHARD_PREPARED = root;
  return () => rmSync(root, { recursive: true, force: true });
}

/**
 * The demo as it stands once every stand-in has finished: `data`, `scripts` and the project in `ridgeline-web`, for one test alone.
 * The data names the project's folder, so a copy works only where it was played. So each worker plays once, at its own place.
 */
export function preparedDemo(env: NodeJS.ProcessEnv): string {
  const info = test.info();
  const place = join(process.env.ORCHARD_PREPARED!, `${info.parallelIndex}`);
  const [now, kept] = [join(place, "now"), join(place, "kept")];
  mkdirSync(place, { recursive: true });
  rmSync(now, { recursive: true, force: true });
  if (!existsSync(kept)) {
    info.setTimeout(info.timeout + 60_000);
    execFileSync(PREPARE, [now], { env, stdio: "inherit" });
    renameSync(now, kept);
  }
  // Keeps who may open what, or Orchard refuses its own data.
  execFileSync("cp", ["-a", kept, now]);
  return now;
}
