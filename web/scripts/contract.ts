import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
export const output = join(root, "web/src/api/generated.ts");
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
    if (statSync(path).isDirectory()) {
      for (const file of readdirSync(path, { recursive: true, encoding: "utf8" }).sort()) {
        const input = join(path, file);
        if (statSync(input).isFile()) add(input);
      }
    } else add(path);
  }
  return hash.digest("hex");
}

const record = (source: string, file: string) => source + " " + createHash("sha256").update(readFileSync(file)).digest("hex");

export function contract() {
  try {
    const source = fingerprint();
    if (existsSync(output) && existsSync(stamp) && readFileSync(stamp, "utf8") === record(source, output)) return false;
    mkdirSync(cache, { recursive: true });
    const work = mkdtempSync(join(cache, "types-"));
    try {
      const file = join(work, "generated.ts");
      execFileSync("cargo", ["test", "--locked", "--quiet", "-p", "orchard-page", "--lib", "--", "--nocapture", "--exact", "types::page::the_page_has_the_types_of_the_host"], {
        cwd: root, stdio: ["ignore", "pipe", "inherit"],
        env: { ...process.env, ORCHARD_TYPES_INPUT: source, ORCHARD_WRITE_TYPES: "1", ORCHARD_TYPES_OUTPUT: file },
      });
      if (fingerprint() !== source) throw new Error("The Rust sources changed while writing the page contract. Run again.");
      const made = record(source, file);
      const changed = !existsSync(output) || made !== record(source, output);
      if (changed) renameSync(file, output);
      writeFileSync(join(work, "stamp"), made);
      renameSync(join(work, "stamp"), stamp);
      return changed;
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  } catch (error) {
    rmSync(output, { force: true });
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not generate web/src/api/generated.ts from Rust. ${reason}`, { cause: error });
  }
}

contract();
