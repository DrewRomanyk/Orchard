// node scripts/tidy.mjs [--clear <worktree> ... [--go]]
import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { ORIGINS, TRUNK } from "./trunk.mjs";

const { values: { clear, go }, positionals } = parseArgs({
  options: { clear: { type: "string", multiple: true }, go: { type: "boolean" } }, allowPositionals: true,
});
if ((!clear && (go || positionals.length)) || clear?.includes("") || positionals.includes("")) {
  console.error("Usage: node scripts/tidy.mjs [--clear <worktree> ... [--go]]");
  process.exit(2);
}

// A Git hook's index or working directory must not override the selected checkout.
for (const key of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete process.env[key];
const run = (cwd, cmd, ...args) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: "pipe" });
const git = (cwd, ...args) => run(cwd, "git", "--no-optional-locks", ...args);
const common = cwd => realpathSync(resolve(cwd, git(cwd, "rev-parse", "--git-common-dir").slice(0, -1)));
const repo = common(".");
const trees = git(".", "worktree", "list", "--porcelain", "-z").split("\0\0").filter(Boolean).map(record => {
  const [name, ...fields] = record.split("\0");
  const value = key => fields.find(line => line.startsWith(key))?.slice(key.length);
  return { root: name.slice(9), head: value("HEAD "), branch: value("branch refs/heads/") ?? "detached" };
});
const selected = new Set([...(clear ?? []), ...positionals].map(path => resolve(path)));
for (const path of selected) if (!trees.some(tree => tree.root === path)) throw Error("Not a listed worktree: " + path);
const base = [ORIGINS, `refs/heads/${TRUNK}`].find(ref => git(".", "for-each-ref", ref).trim());
const caches = {
  target: ["CACHEDIR.TAG", ".rustc_info.json"],
  node_modules: [".modules.yaml"],
  "web/node_modules": [".modules.yaml"],
};
const stat = path => lstatSync(path, { throwIfNoEntry: false });
function keepReason(root, name, markers) {
  const path = join(root, name);
  // A Mac's disk takes Target for target. Only the native call says how the disk itself spells a path.
  if (realpathSync.native(path) !== join(realpathSync.native(root), name) || !stat(path).isDirectory()) return "link or non-directory";
  if (run(root, "find", path, "-iname", ".git", "-print", "-quit")) return "holds a checkout";
  if (!markers.every(file => stat(join(path, file))?.isFile())) return "missing cache markers";
  if (git(dirname(path), "rev-parse", "--show-toplevel").slice(0, -1) !== root) return "part of another repository";
  // In capitals, because such a disk also takes an old long s for an s, which Git's own icase does not.
  const inside = file => (file + "/").toUpperCase().startsWith((name + "/").toUpperCase());
  if (git(root, "ls-files", "-z", "--with-tree=HEAD").split("\0").some(inside)) return "tracked files";
  try { git(root, "check-ignore", "--no-index", "--", name + "/"); }
  catch { return "not ignored"; }
}

if (selected.size) console.log("Use --go only after builds and installs finish. cargo clean does not wait for a running build.");
for (const { root, head, branch } of trees) {
  if (selected.size && !selected.has(root)) continue;
  try {
    const status = !base || !head ? "merge unknown" :
      (git(".", "rev-list", "-1", head, "--not", base).trim() ? "not merged into " : "merged into ") + base.replace(/^refs\/(remotes|heads)\//, "");
    console.log(root, branch, status);
    if (!head || realpathSync(root) !== root || common(root) !== repo ||
        git(root, "rev-parse", "--show-toplevel").slice(0, -1) !== root) throw Error("unavailable checkout");
    const free = () => run(root, "df", "-Pk", root).match(/\s(-?\d+)\s+\d+%\s/)?.[1];
    const before = free();
    let total = 0;
    for (const [name, markers] of Object.entries(caches)) {
      const path = join(root, name);
      if (name.startsWith("web/") && !stat(join(root, "web"))?.isDirectory()) continue;
      if (!stat(path)) continue;
      const reason = keepReason(root, name, markers);
      if (reason) {
        console.log("  Keep", name, reason);
        continue;
      }
      const kib = parseInt(run(root, "du", "-sk", path), 10);
      total += kib;
      console.log(" ", name, kib, "KiB");
      if (!go || keepReason(root, name, markers)) continue;
      // Cargo can otherwise clean a shared build directory configured outside the checkout.
      if (name === "target") run(root, "cargo", "clean", "--offline", "--target-dir", path, "--config", "build.build-dir=" + JSON.stringify(path));
      else rmSync(path, { recursive: true });
    }
    if (!go) console.log("  Cache total", total, "KiB");
    else console.log("  Freed", Math.max(0, free() - before), "KiB on disk");
  } catch (error) {
    console.error(root, error.message);
    process.exitCode = 1;
  }
}
