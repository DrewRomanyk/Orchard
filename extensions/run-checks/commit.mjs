// Which files the commit has, and whether they are still the same.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, readlinkSync } from "node:fs";

// The repository's own settings must not start a program here.
const git = (...args) => execFileSync(
  "git", ["--no-optional-locks", "-c", "core.fsmonitor=false", ...args],
  { encoding: "latin1", maxBuffer: 256 * 1024 * 1024 },
);

// A path can hold any bytes. Latin-1 keeps every one of them.
const bytes = (path) => Buffer.from(path, "latin1");

// Type and permissions, and for a file or link what is in it.
function describe(path) {
  const found = lstatSync(bytes(path), { throwIfNoEntry: false });
  if (!found) return "missing";
  const mode = found.mode.toString(8);
  if (found.isSymbolicLink()) return `${mode} ${readlinkSync(bytes(path), "latin1")}`;
  if (!found.isFile()) return mode;
  return `${mode} ${createHash("sha256").update(readFileSync(bytes(path))).digest("hex")}`;
}

// A folder above a file counts too, because a link in its place could lead anywhere.
function withFolders(files) {
  const all = new Set(files);
  for (const file of files) {
    for (let end = file.lastIndexOf("/"); end > 0; end = file.lastIndexOf("/", end - 1)) {
      all.add(file.slice(0, end));
    }
  }
  return [...all];
}

// Trusts git once, before any check ran. The function it returns reads only the files, because
// a check can change everything git would base its answer on.
export function rememberCommit(revision) {
  const head = git("rev-parse", "HEAD").trim();
  if (head !== revision) throw new Error(`Before the checks: this is ${head}, not ${revision}`);
  const changed = git("status", "--porcelain", "--untracked-files=all");
  if (changed) throw new Error(`Before the checks: these files differ from ${revision}\n${changed}`);

  const entries = git("ls-tree", "-r", "-z", "--full-tree", revision).split("\0").filter(Boolean)
    .map((entry) => ({ module: entry.startsWith("160000 "), path: entry.slice(entry.indexOf("\t") + 1) }));
  for (const { module, path } of entries) {
    if (module && readdirSync(bytes(path)).length > 0) {
      throw new Error(`Before the checks: ${path} is a submodule, which run-checks cannot follow`);
    }
  }
  const before = new Map(
    withFolders(entries.map(({ path }) => path)).map((path) => [path, describe(path)]),
  );
  return (when) => {
    const differ = [...before].filter(([path, was]) => describe(path) !== was).map(([path]) => path);
    if (differ.length === 0) return;
    const shown = differ.slice(0, 20).join("\n");
    throw new Error(`${when}: ${differ.length} files differ from ${revision}\n${shown}`);
  };
}
