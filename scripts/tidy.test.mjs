import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("tidy.mjs", import.meta.url));
const all = ["--go", "--all", "--idle", "0"];
function put(path, text = "data") {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o755 });
}

function setup(t, live = false) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "tidy-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const main = join(dir, "main");
  const tree = join(dir, "a copy");
  const env = { ...process.env, HOME: dir, GIT_CONFIG_NOSYSTEM: "1" };
  if (!live) {
    put(join(dir, "lsof"), '#!/bin/sh\nprintf "p1\\000fcwd\\000n/\\000"\n');
    put(join(dir, "ps"), '#!/bin/sh\necho "1 ' + process.getuid() + ' init"\n');
    env.PATH = dir + ":" + env.PATH;
  }
  mkdirSync(main);
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" });
  git(main, "init", "-qb", "next");
  git(main, "config", "user.name", "Test");
  git(main, "config", "user.email", "test@example.test");
  put(join(main, "source"));
  put(join(main, ".gitignore"), "target/\ndist/\n.env\nnode_modules/\n__pycache__/\nweb/.generated/\nweb/test-results/\nweb/.shots/\nweb/.components/\n");
  git(main, "add", ".");
  git(main, "commit", "-qm", "first");
  git(main, "init", "-q", "--bare", join(dir, "remote"));
  git(main, "remote", "add", "origin", join(dir, "remote"));
  git(main, "push", "-q", "origin", "next");
  git(main, "worktree", "add", "-q", "--detach", tree);
  const tidy = (args = all, cwd = main) => execFileSync(process.execPath, [script, ...args], { cwd, env, encoding: "utf8" });
  const output = join(tree, "target/CACHEDIR.TAG");
  put(output);
  return { dir, main, tree, output, git, tidy, env };
}

const remove = tree => ["--go", "--remove", tree, "--idle", "0"];

test("listing and either cleanup mode require explicit consent", t => {
  const { tree, output, tidy } = setup(t);
  for (const args of [[], ["--all", "--idle", "0"], ["--done"]]) {
    assert.match(tidy(args, args.includes("--done") ? tree : undefined), /target/);
    assert(existsSync(output));
  }
});

test("all clears outputs only, removal needs a named path and go", t => {
  const { tree, output, tidy, git, main } = setup(t);
  assert.match(tidy(), /Freed/);
  assert(!existsSync(output));
  assert(existsSync(tree));
  tidy(remove(tree).slice(1));
  assert(existsSync(tree));
  assert.match(tidy(remove(tree)), /Removed/);
  assert(!existsSync(tree));
  assert(!git(main, "worktree", "list").includes(tree));
});

for (const state of ["rebase-merge/autostash", "rebase-apply", "sequencer", "MERGE_HEAD", "MERGE_AUTOSTASH",
  "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG"]) test("preserve " + state, t => {
  const { tree, git, output, tidy } = setup(t);
  rmSync(dirname(output), { recursive: true });
  const path = join(git(tree, "rev-parse", "--absolute-git-dir").trim(), state);
  put(path, git(tree, "rev-parse", "HEAD"));
  assert.match(tidy(remove(tree)), /in progress/);
  assert(existsSync(path));
});

test("a stopped rebase keeps the actual autostash", t => {
  const { tree, dir, output, tidy, git, env } = setup(t);
  rmSync(dirname(output), { recursive: true });
  put(join(tree, "source"), "work in progress");
  put(join(dir, "editor"), '#!/bin/sh\necho break > "$1"\n');
  env.GIT_SEQUENCE_EDITOR = '"' + join(dir, "editor") + '"';
  git(tree, "rebase", "-i", "--autostash", "HEAD");
  const stash = join(git(tree, "rev-parse", "--absolute-git-dir").trim(), "rebase-merge/autostash");
  assert(existsSync(stash));
  assert.match(tidy(remove(tree)), /in progress/);
  git(tree, "rebase", "--abort");
  assert.equal(readFileSync(join(tree, "source"), "utf8"), "work in progress");
});

test("ORIG_HEAD alone can protect a commit", t => {
  const { tree, output, tidy, git } = setup(t);
  rmSync(dirname(output), { recursive: true });
  git(tree, "commit", "--allow-empty", "-qm", "only here");
  git(tree, "reset", "--hard", "next");
  git(tree, "reflog", "expire", "--expire=now", "HEAD");
  assert.match(tidy(remove(tree)), /ORIG_HEAD/);
  assert(existsSync(tree));
});

test("detached commit reachable only from HEAD reflog survives", t => {
  const { tree, git, output, tidy } = setup(t);
  rmSync(dirname(output), { recursive: true });
  git(tree, "commit", "--allow-empty", "-qm", "only here");
  git(tree, "checkout", "-q", "--detach", "next");
  assert.match(tidy(remove(tree)), /reflog/);
  assert(existsSync(tree));
});

test("ask the server again immediately before removal", t => {
  const { tree, dir, output, tidy, git } = setup(t);
  rmSync(dirname(output), { recursive: true });
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  put(join(dir, "git"), `#!/bin/sh
case " $* " in
  *" ls-remote "*)
    if test -f "${dir}/asked"; then "${real}" -C "${dir}/remote" update-ref -d refs/heads/next; fi
    touch "${dir}/asked";;
esac
exec "${real}" "$@"
`);
  assert.match(tidy(remove(tree)), /cannot confirm remote/);
  assert(existsSync(tree));
});

for (const name of ["dist/notes.md", "web/.shots/before.png", "target/evidence.txt", "web/node_modules/edited.js",
  "dist/work.git/HEAD", "target/debug/.env", "target/.git/config"]) test("keep " + name, t => {
  const { tree, tidy } = setup(t);
  put(join(tree, name));
  tidy();
  tidy(["--done", "--go"], tree);
  assert(existsSync(join(tree, name)));
});

test("a late nested private file survives the last process check", t => {
  const { tree, dir, tidy } = setup(t);
  const late = join(tree, "target/debug/.env");
  mkdirSync(dirname(late));
  put(join(dir, "lsof"), `#!/bin/sh
if test -f "${dir}/seen"; then touch "${late}"; fi
touch "${dir}/seen"
printf 'p1\\000fcwd\\000n/\\000'
`);
  tidy();
  assert(existsSync(late));
});

test("foreign process with no visible files prevents cleanup", t => {
  const { tree, dir, tidy, output } = setup(t);
  put(join(dir, "ps"), "#!/bin/sh\necho '444 12345 other'\n");
  assert.match(tidy(), /another user/);
  assert(existsSync(output));
});

test("non-ASCII checkout is skipped", t => {
  const { main, dir, tidy, git } = setup(t);
  const path = join(dir, "bäum");
  git(main, "worktree", "add", "-q", "--detach", path);
  put(join(path, "target/CACHEDIR.TAG"));
  assert.match(tidy(), /non-ASCII/);
  assert(existsSync(join(path, "target/CACHEDIR.TAG")));
});

test("Linux lsof includes newlines before names", t => {
  const { tree, dir, tidy, output } = setup(t);
  put(join(dir, "lsof"), `#!/bin/sh\nprintf 'p1\\000\\nfcwd\\000\\nn${tree}\\000\\n'\n`);
  assert.match(tidy(), /keep in use/);
  assert(existsSync(output));
});

test("main is kept even when run elsewhere", t => {
  const { tree, main, tidy } = setup(t);
  assert.match(tidy(remove(main), tree), /main .*keep main/);
  assert(existsSync(join(main, "source")));
});

test("current worktree stays with its build", t => {
  const { tree, output, tidy } = setup(t);
  assert.match(tidy(all, tree), /a copy .*keep current/);
  assert.match(tidy(remove(tree), tree), /a copy .*keep current/);
  assert(existsSync(output));
});

test("done clears just this copy, from a subdirectory", t => {
  const { main, tree, output, tidy } = setup(t);
  const paths = ["target/.rustc_info.json", "target/debug/deps/libtest-123456789abcdef0.rlib", "web/dist/assets/main-abcdef12.js"];
  rmSync(output);
  for (const path of paths) put(join(tree, path));
  put(join(main, "target/CACHEDIR.TAG"));
  put(join(tree, ".env"));
  tidy(["--done", "--go"], join(tree, "web"));
  for (const path of paths) assert(!existsSync(join(tree, path)), path);
  assert(existsSync(join(main, "target/CACHEDIR.TAG")));
  assert(existsSync(join(tree, ".env")));
});

for (const [why, prepare, reason, builds] of [
  ["changed", ({ tree }) => put(join(tree, "source"), "edited"), /changed or untracked/],
  ["untracked", ({ tree }) => put(join(tree, "new")), /untracked.*new/],
  ["ignored", ({ tree }) => put(join(tree, ".env")), /ignored.*\.env/],
  ["stale remote", ({ git, dir }) => git(join(dir, "remote"), "update-ref", "-d", "refs/heads/next"), /cannot confirm remote/],
  ["unchecked", ({ git, tree }) => git(tree, "update-index", "--assume-unchanged", "source"), /unchecked index/],
  ["unpushed", ({ git, tree }) => git(tree, "commit", "-qm", "local", "--allow-empty"), /absent from remote/],
  ["locked", ({ git, main, tree }) => git(main, "worktree", "lock", tree), /keep locked/, true],
  ["recent", () => {}, /keep recent/, true],
  ["unknown target", ({ output }) => { rmSync(output); put(join(dirname(output), "personal")); }, /unrecognized target/, true],
  ["tracked in HEAD", ({ git, tree }) => {
    put(join(tree, "target/file"));
    git(tree, "add", "-f", "target/file");
    git(tree, "commit", "-qm", "track output");
    git(tree, "rm", "--cached", "-q", "target/file");
  }, /protected target\/file/, true],
  ["tracked", ({ git, tree }) => { put(join(tree, "target/file")); git(tree, "add", "-f", "target/file"); }, /protected target\/file/, true],
  ["private file inside output", ({ tree }) => put(join(tree, "target/.env")), /protected target\/.env/, true],
]) test(why + " keeps the copy", t => {
  const f = setup(t);
  prepare(f);
  const manual = ["changed", "untracked", "ignored", "stale remote", "unchecked", "unpushed"].includes(why);
  if (manual) rmSync(dirname(f.output), { recursive: true });
  assert.match(f.tidy(manual ? remove(f.tree) : why === "recent" ? ["--all", "--go"] : all), reason);
  assert(existsSync(f.tree));
  assert.equal(existsSync(dirname(f.output)), !!builds);
});

test("a link inside a cache protects it and its destination", t => {
  const { tree, dir, tidy } = setup(t);
  put(join(dir, "outside/data"));
  symlinkSync(join(dir, "outside"), join(tree, "target/link"));
  tidy(["--done", "--go"], tree);
  assert(existsSync(join(dir, "outside/data")));
  assert(existsSync(join(tree, "target/link")));
});

test("invalid arguments never clean", t => {
  const { tree, env, output } = setup(t);
  for (const args of [["--all", "--done"], ["--idle", "0"], ["--all", "--idle", "-1"], ["--all", "--idle", "NaN"]]) {
    const run = spawnSync(process.execPath, [script, ...args], { cwd: tree, env });
    assert.notEqual(run.status, 0);
    assert(existsSync(output));
  }
});

test("symlinked parent, output and marker never authorize deletion", t => {
  const { tree, dir, output, tidy } = setup(t);
  put(join(dir, "outside/dist/a"));
  symlinkSync(join(dir, "outside"), join(tree, "web"));
  symlinkSync(join(dir, "outside/dist"), join(tree, "dist"));
  rmSync(output);
  symlinkSync(join(dir, "outside/dist/a"), output);
  tidy(["--done", "--go"], tree);
  assert(existsSync(output));
  assert(existsSync(join(tree, "web/dist/a")));
  assert(existsSync(join(tree, "dist/a")));
});

for (const kind of ["cwd", "open file", "command line"]) test(kind + " protects builds and checkout", async t => {
  const { tree, main, output, tidy } = setup(t, true);
  if (kind === "open file") {
    const fd = openSync(join(tree, "source"), "r");
    t.after(() => closeSync(fd));
  } else {
    const child = spawn(process.execPath, ["-e", "console.log('ready');setInterval(()=>{},10000)", kind === "cwd" ? "" : tree],
      { cwd: kind === "cwd" ? tree : main });
    t.after(() => child.kill());
    await once(child.stdout, "data");
  }
  assert.match(tidy(), /a copy .*keep in use/);
  assert(existsSync(output));
});

test("a missing checkout is skipped", t => {
  const { tree, tidy } = setup(t);
  rmSync(tree, { recursive: true });
  tidy();
  assert(!existsSync(tree));
});

test("two cleaners exclude each other and stopping releases the lock", async t => {
  const { main, dir, env, tidy, output } = setup(t);
  const lsof = join(dir, "lsof");
  const original = readFileSync(lsof);
  put(lsof, '#!/bin/sh\necho ready >&2\nexit 1\n');
  const child = spawn(process.execPath, [script, ...all], { cwd: main, env });
  t.after(() => child.kill());
  await once(child, "exit");
  assert.notEqual(child.exitCode, 0);
  assert(existsSync(output));
  put(lsof, '#!/bin/sh\ntouch ready\nwhile test -f ready; do sleep 0.1; done\n');
  const run = spawn(process.execPath, [script, ...all], { cwd: main, env });
  const ready = join(main, "ready");
  t.after(() => { run.kill(); rmSync(ready, { force: true }); });
  for (let i = 0; i < 100 && !existsSync(ready); i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert(existsSync(ready));
  const other = spawnSync(process.execPath, [script, "--done", "--go"], { cwd: main, env, encoding: "utf8" });
  assert.match(other.stderr, /Cannot lock/);
  run.kill("SIGKILL");
  await once(run, "exit");
  rmSync(ready);
  put(lsof, original);
  tidy();
  assert(!existsSync(output));
});

for (const flags of [[], ["--changed"]]) test("disk thresholds for " + (flags[0] ?? "full checks"), () => {
  for (const gb of [9, 10, 24, 25]) {
    const source = `
      import fs from "node:fs";
      import cp from "node:child_process";
      import { syncBuiltinESMExports } from "node:module";
      fs.statfsSync = () => ({ bavail: ${gb}, bsize: 2 ** 30 });
      cp.execFileSync = () => process.exit(42);
      syncBuiltinESMExports();
    `;
    const preload = "data:text/javascript," + encodeURIComponent(source);
    const check = fileURLToPath(new URL("check.mjs", import.meta.url));
    const r = spawnSync(process.execPath, ["--import", preload, check, ...flags], { encoding: "utf8" });
    assert.equal(r.status, gb < 10 ? 73 : 42, r.stderr);
    assert.equal(r.stderr.split("\n").filter(Boolean).length, gb < 25 ? 1 : 0);
  }
});
