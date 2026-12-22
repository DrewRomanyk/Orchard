// Type checks one sample of everything the Host sends against the client's contract. It needs the
// web packages, so it joins scripts/check.mjs once `web` has its lock file. Until then, run it as
//   node scripts/check-samples.mjs <path to typescript/bin/tsc>
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const [tsc = join(root, "web/node_modules/typescript/bin/tsc")] = process.argv.slice(2);
const samples = join(root, "target/samples");

// Left over samples would hide that a type is gone.
rmSync(samples, { recursive: true, force: true });
mkdirSync(samples, { recursive: true });

try {
  execFileSync("cargo", ["test", "--quiet", "--locked", "-p", "orchard-host", "--test", "contract"], {
    cwd: root, stdio: "inherit", env: { ...process.env, ORCHARD_SAMPLES: samples },
  });
  // An imported JSON file loses its exact words ("ready" becomes string), so copy the text.
  const names = readdirSync(samples).map(file => basename(file, ".json")).sort();
  if (names.length === 0) throw new Error("The Host wrote no samples.");
  const lines = names.map(name =>
    `export const ${name}: T.${name}[] = ${readFileSync(join(samples, `${name}.json`), "utf8")};`);
  const file = join(samples, "samples.ts");
  writeFileSync(file, ['import type * as T from "../../web/src/api/types.ts";', ...lines, ""].join("\n"));
  execFileSync(process.execPath, [
    tsc, "--ignoreConfig", "--noEmit", "--strict", "--exactOptionalPropertyTypes", "--allowImportingTsExtensions",
    "--target", "es2023", "--module", "esnext", "--moduleResolution", "bundler", "--types", "", file,
  ], { cwd: root, stdio: "inherit" });
  console.log(`${names.length} types agree with web/src/api/types.ts.`);
} catch (error) {
  console.error(error.message);
  process.exit(error.status ?? 1);
}
