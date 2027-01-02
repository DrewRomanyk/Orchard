import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const output = join(root, "web/src/api/generated.ts");
const cache = join(root, "web/.generated");
const stamp = join(cache, "contract");
export const inputs = [
  "Cargo.toml", "Cargo.lock", "mise.toml", "web/scripts/contract.ts",
  "crates/page", "crates/host/src/types.rs", "crates/host/src/types", "crates/store/src/threads/limit.rs",
  "contracts/worker-tools/finish_phase.schema.json", "contracts/artifact/answer.schema.json",
].map(file => join(root, file));

function fingerprint() {
  const hash = createHash("sha256");
  function add(path: string) {
    hash.update(path).update("\0");
    hash.update(readFileSync(path)).update("\0");
  }
  for (const path of inputs) {
    if (path.endsWith("/types") || path.endsWith("/page")) {
      for (const file of readdirSync(path, { recursive: true, withFileTypes: true })) {
        if (file.isFile()) add(join(file.parentPath, file.name));
      }
    } else add(path);
  }
  return hash.digest("hex");
}

const record = (source: string, file: string) => source + " " + createHash("sha256").update(readFileSync(file)).digest("hex");

export function contract() {
  try {
    const source = fingerprint();
    if (existsSync(output) && existsSync(stamp) && readFileSync(stamp, "utf8") === record(source, output)) return;
    mkdirSync(cache, { recursive: true });
    const work = mkdtempSync(join(cache, "types-"));
    try {
      const file = join(work, "generated.ts");
      execFileSync("cargo", ["test", "--locked", "--quiet", "-p", "orchard-page", "--lib", "--", "--exact", "types::page::the_page_has_the_types_of_the_host"], {
        cwd: root, stdio: ["ignore", "pipe", "inherit"],
        env: { ...process.env, ORCHARD_TYPES_INPUT: source, ORCHARD_WRITE_TYPES: "1", ORCHARD_TYPES_OUTPUT: file },
      });
      if (fingerprint() !== source) throw new Error("The Rust sources changed while writing the page contract. Run again.");
      const made = record(source, file);
      if (!existsSync(output) || made !== record(source, output)) renameSync(file, output);
      writeFileSync(join(work, "stamp"), made);
      renameSync(join(work, "stamp"), stamp);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  } catch (error) {
    rmSync(output, { force: true });
    throw new Error("Could not generate web/src/api/generated.ts from Rust.", { cause: error });
  }
}

contract();
