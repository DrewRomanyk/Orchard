import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("tidy.mjs", import.meta.url));
const all = ["--all", "--idle", "0"];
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

test("listing is read only, all removes a clean remote copy and leaves the main worktree", t => {
  const { main, tree, output, git, tidy } = setup(t);
  assert.match(tidy([]), /a copy .*B .*h idle, keep recent/);
  assert(existsSync(output));
  assert.match(tidy(), /Removed .*a copy\nFreed/);
  assert(!existsSync(tree));
  assert(!git(main, "worktree", "list").includes(tree));
  assert(existsSync(join(main, "source")));
});

test("main is kept even when run elsewhere", t => {
  const { tree, main, tidy } = setup(t);
  assert.match(tidy(all, tree), /main .*clear outputs only main/);
  assert(existsSync(join(main, "source")));
});

test("current worktree stays with its build", t => {
  const { tree, output, tidy } = setup(t);
  assert.match(tidy(all, tree), /a copy .*keep current/);
  assert(existsSync(output));
});

test("done clears just this copy, from a subdirectory", t => {
  const { main, tree, output, tidy } = setup(t);
  const paths = ["target/.rustc_info.json", "web/node_modules/a", "web/dist/a", "web/test-results/a", "web/.generated/a",
    "web/.shots/a", "web/.components/a", "scripts/__pycache__/a"];
  rmSync(output);
  for (const path of paths) put(join(tree, path));
  put(join(main, "target/CACHEDIR.TAG"));
  put(join(tree, ".env"));
  tidy(["--done"], join(tree, "web"));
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
  assert.match(f.tidy(why === "recent" ? ["--all"] : all), reason);
  assert(existsSync(f.tree));
  assert.equal(existsSync(dirname(f.output)), !!builds);
});

test("a link inside a cache is unlinked without touching its destination", t => {
  const { tree, dir, tidy } = setup(t);
  put(join(dir, "outside/data"));
  symlinkSync(join(dir, "outside"), join(tree, "target/link"));
  tidy(["--done"], tree);
  assert(existsSync(join(dir, "outside/data")));
  assert(!existsSync(join(tree, "target")));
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
  tidy(["--done"], tree);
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
  const other = spawnSync(process.execPath, [script, "--done"], { cwd: main, env, encoding: "utf8" });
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
      process.argv = ["node", "scripts/check.mjs", ...${JSON.stringify(flags)}];
      await import(${JSON.stringify(new URL("check.mjs", import.meta.url).href)});
    `;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", source], { encoding: "utf8" });
    assert.equal(r.status, gb < 10 ? 73 : 42, r.stderr);
    assert.equal(r.stderr.split("\n").filter(Boolean).length, gb < 25 ? 1 : 0);
  }
});
