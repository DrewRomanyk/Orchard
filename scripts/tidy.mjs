// node scripts/tidy.mjs [--done | --all | --remove path] [--idle hours] [--go]
import { execFileSync } from "node:child_process";
import { lstatSync, openSync, readdirSync, mkdtempSync, renameSync, realpathSync, rmdirSync, rmSync, statfsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values: { all, done, idle, go, remove } } = parseArgs({ options: {
  remove: { type: "string" }, go: { type: "boolean" }, all: { type: "boolean" }, done: { type: "boolean" }, idle: { type: "string" },
} });
const hours = Number(idle ?? 10);
if ([all, done, remove].filter(Boolean).length > 1 || (go && !all && !done && !remove) || remove === "" ||
    (idle !== undefined && ((!all && !remove) || !idle.trim() || !Number.isFinite(hours) || hours < 0))) {
  console.error("Usage: node scripts/tidy.mjs [--done | --all | --remove path] [--idle hours] [--go]");
  process.exit(2);
}

// Never let an inherited Git hook environment redirect checks to a different index.
for (const name of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY"])
  delete process.env[name];
process.env.GIT_TERMINAL_PROMPT = "0";
process.env.GIT_NO_REPLACE_OBJECTS = "1";

const run = (cwd, command, ...args) => execFileSync(command, args, {
  cwd, timeout: args.includes("ls-remote") ? 15000 : undefined, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"],
});
const git = (cwd, ...args) => run(cwd, "git", "--no-optional-locks", "-c", "core.fsmonitor=false", ...args);
const pathOf = (cwd, option) => realpathSync(resolve(cwd, git(cwd, "rev-parse", option).slice(0, -1)));
const here = pathOf(".", "--show-toplevel");
const common = pathOf(here, "--git-common-dir");
const trees = () => git(here, "worktree", "list", "--porcelain", "-z").split("\0\0").filter(Boolean).map(record => {
  const [name, ...fields] = record.split("\0");
  return { root: name.slice("worktree ".length), locked: fields.some(f => /^locked( |$)/.test(f)), bare: fields.includes("bare") };
});

function lock() {
  // flock belongs to the open file description. The parent keeps it until exit, even on a signal.
  const fd = openSync(common, "r");
  try {
    execFileSync("python3", ["-c", "import fcntl; fcntl.flock(3, fcntl.LOCK_EX | fcntl.LOCK_NB)"],
      { stdio: ["ignore", "ignore", "pipe", fd] });
  } catch {
    console.error("Cannot lock the repository for tidy. Another run may be active. Check python3 and try again.");
    process.exit(1);
  }
}

function processes() {
  const rows = run(here, "ps", "-axww", "-o", "pid=,uid=,command=").trim().split("\n");
  const commands = rows.map(line => line.trim().match(/^(\d+)\s+(-?\d+)\s+(.+)$/));
  if (commands.some(row => !row)) throw Error("unreadable process list");
  const files = [];
  const visible = new Set();
  const cwd = new Set();
  let pid, fd;
  for (const field of run(here, "lsof", "-nP", "-Fpfn0").split("\0")) {
    const key = field.replace(/^\n+/, "");
    if (key.startsWith("p")) pid = Number(key.slice(1));
    if (key.startsWith("f")) fd = key.slice(1);
    if (key.startsWith("n/")) {
      visible.add(pid);
      if (fd === "cwd") cwd.add(pid);
      if (pid !== process.pid && !(done && pid === process.ppid && fd === "cwd")) files.push(key.slice(1));
    }
  }
  if (!visible.size) throw Error("unreadable open files");
  const unknown = commands.some(([, id, uid]) => Number(uid) !== process.getuid() && !cwd.has(Number(id)));
  return root => {
    if (/[^ -~]|\\/.test(root)) return "non-ASCII or escaped path";
    if (files.some(file => file === root || file.startsWith(root + "/")) ||
        commands.some(([, id, , command]) => Number(id) !== process.pid && command.includes(root))) return "in use";
    return unknown ? "cannot inspect another user's process" : "";
  };
}

const markers = ["CACHEDIR.TAG", ".rustc_info.json"];
const rustOutput = path => markers.some(marker => inspect(join(path, marker))?.isFile());
const outputs = new Set(["target", "dist", "web/dist", "node_modules", "web/node_modules"]);
function generated(folder, path, info) {
  if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) return false;
  if (folder === "target") {
    if (markers.includes(path)) return info.isFile();
    if (!/^(debug|release|tmp)(\/|$)/.test(path)) return false;
    if (info.isDirectory()) return /^(debug|release|tmp)$|^(debug|release)\/(deps|examples|build|incremental|\.fingerprint)(\/|$)/.test(path);
    return /\.(rlib|rmeta|so|dylib|o|d|a|bin|lock|profraw)$/.test(path) ||
      /^(debug|release)\/(\.cargo-lock|orchard[\w-]*|deps\/[\w-]+-[a-f0-9]{16}|build\/[\w-]+-[a-f0-9]{16}\/(build[-_]script[-_]build[\w-]*|output|root-output|stderr|invoked.timestamp))$/.test(path) ||
      /^(debug|release)\/\.fingerprint\/[\w-]+-[a-f0-9]{16}\/(invoked.timestamp|(dep-)?(test-|run-)?(lib|bin|build-script|integration-test)-[\w-]+(\.json)?|output-[\w-]+)$/.test(path);
  }
  if (folder.endsWith("dist")) return info.isDirectory() ? path === "assets" : /^assets\/[\w.-]+-[\w-]{8,}\.(js|css)(\.map)?$/.test(path);
  // Installed package files can include local edits. Only discard the Vite optimizer cache.
  return info.isDirectory() ? /^\.vite(\/deps)?$/.test(path) : /^\.vite\/deps\/(_metadata\.json|package\.json|[\w.-]+\.js(\.map)?)$/.test(path);
}
const privateFile = /^(?:\.env(?:\..*)?|.*\.db(?:-.*)?|.*\.sqlite.*|\.local|\.git)$/i;
const inspect = path => lstatSync(path, { throwIfNoEntry: false });
const free = path => {
  const { bavail, bsize } = statfsSync(path);
  return bavail * bsize;
};
const size = bytes => bytes < 1024 ? bytes + " B" : bytes < 2 ** 20 ? Math.ceil(bytes / 1024) + " KiB"
  : bytes < 2 ** 30 ? Math.ceil(bytes / 2 ** 20) + " MiB" : (bytes / 2 ** 30).toFixed(2) + " GiB";

function identity(root) {
  if (realpathSync(root) !== root || pathOf(root, "--show-toplevel") !== root || pathOf(root, "--git-common-dir") !== common)
    throw Error("worktree moved or replaced");
  return pathOf(root, "--git-dir");
}

function inventory(root) {
  const admin = identity(root);
  const tracked = new Set(git(root, "ls-files", "-z", "--with-tree=HEAD").split("\0"));
  const untracked = new Set(git(root, "ls-files", "--others", "--exclude-standard", "-z").split("\0"));
  const folders = [];
  const keep = new Set();
  let newest = 0;
  function stat(path) {
    const info = lstatSync(path);
    newest = Math.max(newest, info.mtimeMs);
    return info;
  }
  for (const name of ["HEAD", "index", "logs/HEAD"]) {
    const info = inspect(join(admin, name));
    if (info) newest = Math.max(newest, info.mtimeMs);
  }
  const device = stat(root).dev;
  function visit(rel, output) {
    for (const name of readdirSync(join(root, rel))) {
      const file = join(rel, name);
      if (file === ".git") continue;
      const path = join(root, file);
      const info = stat(path);
      if (info.dev !== device) throw Error("another filesystem at " + file);
      if (output) {
        output.bytes += info.blocks * 512;
        if (untracked.has(file) || tracked.has(file) || privateFile.test(name) ||
            !generated(output.file, file.slice(output.file.length + 1), info)) output.keep ??= file;
        output.entries.set(file.slice(output.file.length + 1), info);
        if (info.isDirectory() && name !== ".git") visit(file, output);
        continue;
      }
      if (!info.isDirectory()) {
        if (!tracked.has(file)) keep.add((untracked.has(file) ? "untracked " : "ignored ") + file);
        continue;
      }
      if (tracked.has(file) || privateFile.test(name)) {
        keep.add("protected " + file);
      } else if (outputs.has(file)) {
        if (file === "target" && !rustOutput(path)) {
          keep.add("unrecognized target");
          continue;
        }
        const folder = { file, entries: new Map(), bytes: info.blocks * 512, ino: info.ino, modified: info.mtimeMs };
        visit(file, folder);
        if (folder.keep) keep.add("protected " + folder.keep);
        else {
          try {
            git(root, "check-ignore", "--no-index", "--", file + "/");
            folders.push(folder);
          } catch {
            keep.add("not ignored " + file);
          }
        }
      } else visit(file);
    }
  }
  visit("");
  return { folders, keep, age: (Date.now() - newest) / 3600000, admin };
}

// A local remote-tracking ref can outlive the branch it describes. Before dropping
// a checkout, require a containing tip that the remote still advertises.
function published(root) {
  const tips = new Set(git(root, "for-each-ref", "--contains=HEAD", "--format=%(objectname)", "refs/remotes/").trim().split("\n"));
  for (const remote of git(here, "remote").trim().split("\n").filter(Boolean)) {
    try {
      const heads = git(here, "ls-remote", "--heads", "--", remote);
      if (heads.split("\n").some(line => line && tips.has(line.split("\t")[0]))) return true;
    } catch {
      // An unreachable server provides no proof.
    }
  }
  return false;
}

function reasons(root) {
  const why = [];
  const admin = identity(root);
  for (const state of ["rebase-merge", "rebase-apply", "sequencer", "MERGE_HEAD", "MERGE_AUTOSTASH",
    "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG", "BISECT_START", "REBASE_HEAD", "index.lock"]) {
    if (inspect(join(admin, state))) why.push("in progress " + state);
  }
  const commits = git(root, "reflog", "show", "--format=%H", "HEAD").split("\n").filter(Boolean);
  if (inspect(join(admin, "ORIG_HEAD"))) commits.push("ORIG_HEAD");
  if (commits.length && git(root, "rev-list", "-1", ...new Set(commits), "--not", "--branches", "--tags", "--remotes").trim())
    why.push("commit only in reflog or ORIG_HEAD");
  const status = git(root, "status", "--porcelain", "-z", "--untracked-files=all", "--ignore-submodules=none");
  if (status) why.push("changed or untracked files");
  if (git(root, "ls-files", "-v", "-z").split("\0").some(file => /^[a-zS] /.test(file))) why.push("unchecked index entries");
  if (git(root, "rev-list", "-1", "HEAD", "--not", "--remotes").trim()) why.push("commit absent from remote branches");
  return why;
}

// Move first, then compare the entire snapshot. Never recursively unlink a new arrival.
function clear(root, { file, entries, ino, modified }) {
  const path = join(root, file);
  const info = lstatSync(path);
  if (realpathSync(path) !== path || info.ino !== ino || info.mtimeMs !== modified ||
      git(root, "ls-files", "-z", "--with-tree=HEAD", "--", ":(literal)" + file)) throw Error("changed output " + file);
  git(root, "check-ignore", "--no-index", "--", file + "/");
  const temp = mkdtempSync(join(dirname(path), ".tidy-"));
  const held = join(temp, "output");
  try {
    renameSync(path, held);
    if (lstatSync(held).ino !== ino) throw Error("replaced output");
    const names = readdirSync(held, { recursive: true, withFileTypes: true })
      .map(entry => relative(held, join(entry.parentPath, entry.name)));
    if (names.length !== entries.size || names.some(name => {
      const old = entries.get(name);
      const now = lstatSync(join(held, name));
      return !old || old.ino !== now.ino || old.mtimeMs !== now.mtimeMs || old.size !== now.size;
    })) {
      console.log("Changed during inspection, keeping", file);
      return;
    }
    for (const [name, old] of [...entries].reverse()) {
      const item = join(held, name);
      if (old.isDirectory()) rmdirSync(item);
      else rmSync(item);
    }
    rmdirSync(held);
  } finally {
    if (inspect(held)) {
      if (inspect(path)) throw Error("output recreated, recover original from " + held);
      renameSync(held, path);
    }
    rmdirSync(temp);
  }
}

function handle({ root, locked, bare }, main, busy) {
  if (bare) return console.log(root, "bare repository");
  const { folders, keep, age, admin } = inventory(root);
  const stops = [];
  if (root === main) keep.add("main");
  if (!done && root === here) stops.push("current");
  if (locked) stops.push("locked");
  if (!done && age < hours) stops.push("recent");
  const use = busy(root);
  if (use) stops.push(use);
  for (const reason of reasons(root)) keep.add(reason);
  if (remove && folders.length) keep.add("clear outputs separately first");
  if (remove && !stops.length && !keep.size && !published(root)) keep.add("cannot confirm remote branch");
  const bytes = folders.reduce((sum, f) => sum + f.bytes, 0);
  const action = stops.length || (remove && keep.size) ? "keep" : remove ? "may remove checkout" : "clear outputs only";
  console.log(root, size(bytes), age.toFixed(1) + "h idle,", action, [...stops, ...keep].join(", "));
  for (const folder of folders) console.log("  Output", folder.file, size(folder.bytes));
  if (!go || stops.length || (remove ? keep.size : !folders.length)) return;

  const available = free(root);
  if (identity(root) !== admin || !trees().some(t => t.root === root && !t.locked) || processes()(root))
    throw Error("worktree replaced, locked or now in use");
  if (remove) {
    if (!published(root)) return console.log("Keeping checkout, cannot confirm remote branch");
    const again = inventory(root);
    if (again.keep.size || again.folders.length || again.age < hours || reasons(root).length ||
        git(root, "ls-files", "--others", "-z")) throw Error("worktree changed");
    git(here, "worktree", "remove", "--", root);
    console.log("Removed", root);
  } else {
    for (const folder of folders) clear(root, folder);
  }
  console.log("Freed", size(Math.max(0, free(remove ? dirname(root) : root) - available)), "on disk");
}

if (go) lock();
const list = trees();
const selected = remove ? resolve(remove) : done ? here : undefined;
if (selected && !list.some(tree => tree.root === selected)) throw Error("Name a listed worktree path");
let busy;
try {
  busy = processes();
} catch {
  console.error("Cannot verify process use. Check ps and lsof. Keeping every worktree.");
  busy = () => "process use unknown";
  process.exitCode = 1;
}
for (const tree of list) {
  if (selected && tree.root !== selected) continue;
  try {
    handle(tree, list[0].root, busy);
  } catch (error) {
    console.error(tree.root, "skipped:", error.message.split("\n")[0]);
    if (inspect(tree.root)) process.exitCode = 1;
  }
}
