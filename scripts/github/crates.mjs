// Only a whole build of main leaves crates for pull requests. See docs/decisions/005-join.md.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { TRUNK } from "../trunk.mjs";

const ask = (program, ...args) => execFileSync(program, args, { encoding: "utf8", maxBuffer: 1 << 27, timeout: 30_000 });
const sum = bytes => createHash("sha256").update(bytes).digest("hex");

/** Cargo fingerprints do not cover every input to a native build script. */
export function keyOf(files, tools, env) {
  const flags = Object.entries(env).filter(([name]) => /^(CARGO_(PROFILE_|BUILD_|TARGET_|INCREMENTAL|ENCODED_RUSTFLAGS)|RUSTFLAGS|RUSTC|CC$|CFLAGS|CXX|AR$|LDFLAGS|ImageOS|ImageVersion|RUNNER_ARCH|RUNNER_OS)/.test(name)).sort();
  return sum(JSON.stringify([files, tools, flags]));
}

const key = () => keyOf(ask("git", "ls-files", "--stage", "--", "Cargo.lock", "Cargo.toml", "*/Cargo.toml", ".cargo", "mise.toml", "scripts/github/crates.mjs", ".github/workflows/github.yml"),
  [ask("rustc", "-vV"), ask("cargo", "-V"), ask("cc", "--version"), ask("ld", "--version")], process.env);

/** Pick by the package that owns a unit, never by subtracting the names of today's Orchard programs. */
export function registryFiles({ packages, workspace_members, resolve }, debug) {
  const registry = new Set(packages.filter(one => one.source?.startsWith("registry+")).map(one => one.id));
  const names = new Set(packages.filter(one => registry.has(one.id)).map(one => one.name));
  // A patch can make a registry crate depend on local code.
  if (packages.some(one => !registry.has(one.id) && (!workspace_members.includes(one.id) || names.has(one.name)))
    || resolve.nodes.some(one => registry.has(one.id) && one.dependencies.some(id => !registry.has(id)))) throw new Error("The crates are not independent of this checkout.");
  const files = [], units = new Set();
  for (const dir of readdirSync(join(debug, ".fingerprint"))) {
    const match = /^(.+)-([a-f0-9]{16})$/.exec(dir);
    if (!match || !names.has(match[1])) continue;
    units.add(match[2]);
    files.push(`.fingerprint/${dir}`);
    if (existsSync(join(debug, "build", dir))) files.push(`build/${dir}`);
  }
  for (const file of readdirSync(join(debug, "deps"))) {
    const match = /^lib[\w]+-([a-f0-9]{16})\.(rlib|rmeta|so)$/.exec(file);
    if (match && units.has(match[1])) files.push(`deps/${file}`);
  }
  return files;
}

export function save(folder, debug, identity, metadata) {
  const files = registryFiles(metadata, debug);
  mkdirSync(folder, { recursive: true });
  const tar = execFileSync("tar", ["-C", debug, "-cf", "-", "--null", "-T", "-"], { input: files.join("\0") + "\0", maxBuffer: 1 << 30 });
  const archive = zstdCompressSync(tar);
  writeFileSync(join(folder, "crates.tar.zst"), archive);
  writeFileSync(join(folder, "key"), identity + " " + sum(archive));
}

export function restore(folder, target, identity) {
  const archive = readFileSync(join(folder, "crates.tar.zst"));
  if (readFileSync(join(folder, "key"), "utf8") !== identity + " " + sum(archive)) return false;
  // No file from a partial extraction may reach Cargo.
  mkdirSync(target, { recursive: true });
  const staging = mkdtempSync(join(target, "crates-"));
  try {
    execFileSync("tar", ["-C", staging, "-xf", "-"], { input: zstdDecompressSync(archive, { maxOutputLength: 1 << 30 }) });
    renameSync(staging, join(target, "debug"));
    return true;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = join(process.env.RUNNER_TEMP, "crates");
  if (process.argv[2] === "save" && process.env.GITHUB_EVENT_NAME === "push" && process.env.GITHUB_REF === `refs/heads/${TRUNK}`) {
    save(folder, "target/debug", key(), JSON.parse(ask("cargo", "metadata", "--offline", "--locked", "--all-features", "--format-version=1")));
    appendFileSync(process.env.GITHUB_OUTPUT, "saved=yes\n");
  } else if (process.argv[2] === "restore" && process.env.GITHUB_EVENT_NAME === "pull_request") {
    console.log(restore(folder, "target", key()) ? "Restored registry crates." : "The crates do not match. Building from scratch.");
  } else throw new Error(`Only ${TRUNK} supplies crates and only pull requests use them.`);
}
