// node scripts/tidy.mjs [--done | --all [--idle hours]]
import { execFileSync } from "node:child_process";
import { lstatSync, openSync, readdirSync, readlinkSync, realpathSync, rmdirSync, rmSync, statfsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values: { all, done, idle } } = parseArgs({ options: {
  all: { type: "boolean" }, done: { type: "boolean" }, idle: { type: "string" },
} });
const hours = Number(idle ?? 10);
if ((all && done) || (idle !== undefined && (!all || !idle.trim() || !Number.isFinite(hours) || hours < 0))) {
  console.error("Usage: node scripts/tidy.mjs [--done | --all [--idle hours]]");
  process.exit(2);
}

// Never let an inherited Git hook environment redirect checks to a different index.
for (const name of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY"])
  delete process.env[name];
process.env.GIT_TERMINAL_PROMPT = "0";
process.env.GIT_NO_REPLACE_OBJECTS = "1";

const run = (cwd, command, ...args) => execFileSync(command, args, {
  cwd, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"],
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

// Minimal Linux installations may have procfs but no lsof.
function procFiles() {
  const files = [];
  for (const pid of readdirSync("/proc").filter(name => /^\d+$/.test(name))) {
    const dir = join("/proc", pid);
    try {
      if (inspect(dir)?.uid !== process.getuid()) continue;
      for (const name of ["cwd", "exe", ...readdirSync(join(dir, "fd")).map(n => "fd/" + n)]) {
        try {
          files.push(readlinkSync(join(dir, name)));
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return files;
}

function processes() {
  const commands = run(here, "ps", "-axww", "-o", "command=");
  let files;
  try {
    files = run(here, "lsof", "-nP", "-Fn0").split("\0").filter(field => field.startsWith("n/")).map(field => field.slice(1));
  } catch (error) {
    if (process.platform !== "linux" || error.code !== "ENOENT") throw error;
    files = procFiles();
  }
  if (!commands.trim() || !files.length) throw Error("Cannot inspect processes");
  return root => commands.includes(root) || files.some(file => file === root || file.startsWith(root + "/"));
}

const markers = ["CACHEDIR.TAG", ".rustc_info.json"];
const rustOutput = path => markers.some(marker => inspect(join(path, marker))?.isFile());
const web = new Set(["web/.generated", "web/test-results", "web/.shots", "web/.components"]);
const generated = new Set(["node_modules", "dist", "__pycache__"]);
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
        if (untracked.has(file) || tracked.has(file) || privateFile.test(name)) output.keep ??= file;
        if (info.isDirectory() && name !== ".git") visit(file, output);
        continue;
      }
      if (!info.isDirectory()) {
        if (!tracked.has(file)) keep.add((untracked.has(file) ? "untracked " : "ignored ") + file);
        continue;
      }
      if (tracked.has(file) || privateFile.test(name)) {
        keep.add("protected " + file);
      } else if (file === "target" || generated.has(name) || web.has(file)) {
        if (file === "target" && !rustOutput(path)) {
          keep.add("unrecognized target");
          continue;
        }
        const folder = { file, bytes: info.blocks * 512, ino: info.ino, modified: info.mtimeMs };
        visit(file, folder);
        if (folder.keep) keep.add("protected " + folder.keep);
        else folders.push(folder);
      } else visit(file);
    }
  }
  visit("");
  return { folders, keep, age: (Date.now() - newest) / 3600000, admin };
}

// A local remote-tracking ref can outlive the branch it describes. Before dropping
// a checkout, require a containing tip that the remote still advertises.
const advertised = new Map();
function published(root) {
  const tips = git(root, "for-each-ref", "--contains=HEAD", "--format=%(objectname)", "refs/remotes/").trim().split("\n");
  for (const remote of git(here, "remote").trim().split("\n").filter(Boolean)) {
    if (!advertised.has(remote)) {
      try {
        const heads = git(here, "ls-remote", "--heads", "--", remote);
        advertised.set(remote, new Set(heads.split("\n").filter(Boolean).map(line => line.split("\t")[0])));
      } catch {
        advertised.set(remote, new Set());
      }
    }
    if (tips.some(tip => advertised.get(remote).has(tip))) return true;
  }
  return false;
}

function reasons(root) {
  const why = [];
  const status = git(root, "status", "--porcelain", "-z", "--untracked-files=all", "--ignore-submodules=none");
  if (status) why.push("changed or untracked files");
  if (git(root, "ls-files", "-v", "-z").split("\0").some(file => /^[a-zS] /.test(file))) why.push("unchecked index entries");
  if (git(root, "rev-list", "-1", "HEAD", "--not", "--remotes").trim()) why.push("commit absent from remote branches");
  return why;
}

function handle({ root, locked, bare }, main, busy) {
  if (bare) return console.log(root, "bare repository");
  const { folders, keep, age, admin } = inventory(root);
  const stops = [];
  if (root === main) keep.add("main");
  if (root === here) stops.push("current");
  if (locked) stops.push("locked");
  if (age < hours) stops.push("recent");
  if (busy?.(root)) stops.push("in use");
  for (const reason of reasons(root)) keep.add(reason);
  if (all && !stops.length && !keep.size && !published(root)) keep.add("cannot confirm remote branch");
  const bytes = folders.reduce((sum, f) => sum + f.bytes, 0);
  const action = stops.length ? "keep" : keep.size ? "clear outputs only" : "may remove after remote check";
  console.log(root, size(bytes), age.toFixed(1) + "h idle,", done ? "clear own outputs" : action,
    [...(done ? [] : stops), ...keep].slice(0, 6).join(", "));
  if (!done && (!all || stops.length)) return;
  if (!folders.length && (done || keep.size)) return;

  const available = free(root);
  const measuring = lstatSync(root).dev === lstatSync(here).dev;
  function verify() {
    if (identity(root) !== admin) throw Error("worktree replaced");
    if (!done && (!trees().some(t => t.root === root && !t.locked) || processes()(root))) throw Error("locked or now in use");
  }
  verify();
  for (const { file, ino, modified } of folders) {
    const path = join(root, file);
    const info = lstatSync(path);
    if (realpathSync(path) !== path || info.ino !== ino || info.mtimeMs !== modified ||
        git(root, "ls-files", "-z", "--with-tree=HEAD", "--", ":(literal)" + file)) throw Error("changed output " + file);
    if (file !== "target") {
      rmSync(path, { recursive: true });
      continue;
    }
    // Keep the identifying files until last so an interrupted build cleanup can resume.
    if (!rustOutput(path)) throw Error("unrecognized target");
    for (const name of readdirSync(path)) {
      if (!markers.includes(name)) rmSync(join(path, name), { recursive: true });
    }
    for (const name of markers) rmSync(join(path, name), { force: true });
    rmdirSync(path);
  }
  let after = root;
  if (!done && !keep.size) {
    verify();
    if (reasons(root).length || !published(root) || git(root, "ls-files", "--others", "-z")) throw Error("new files or commits");
    git(here, "worktree", "remove", "--", root);
    after = measuring ? here : resolve(root, "..");
    console.log("Removed", root);
  }
  console.log("Freed", size(Math.max(0, free(after) - available)), "on disk");
}

if (done || all) lock();
const list = trees();
let busy;
if (!done) {
  try {
    busy = processes();
  } catch {
    console.error("Cannot verify process use. Check ps and lsof. Keeping every worktree.");
    busy = () => true;
    process.exitCode = 1;
  }
}
for (const tree of list) {
  if (done && tree.root !== here) continue;
  try {
    handle(tree, list[0].root, busy);
  } catch (error) {
    console.error(tree.root, "skipped:", error.message.split("\n")[0]);
    if (inspect(tree.root)) process.exitCode = 1;
  }
}
