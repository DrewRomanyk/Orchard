// Guards data: only caches are cleared, and never those of others
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { TRUNK } from "./trunk.mjs";

const script = fileURLToPath(new URL("tidy.mjs", import.meta.url));
function put(path, text = "data") {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "tidy-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const main = join(dir, "main");
  const tree = join(dir, "a copy");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env });
  const tidy = (...args) => execFileSync(process.execPath, [script, ...args], { cwd: main, env, encoding: "utf8", stdio: "pipe" });
  mkdirSync(main);
  git(main, "init", "-qb", TRUNK);
  git(main, "config", "user.name", "Test");
  git(main, "config", "user.email", "test@example.test");
  put(join(main, ".gitignore"), "/target/\nnode_modules/\ndist/\n");
  put(join(main, "Cargo.toml"), '[package]\nname="sample"\nversion="0.1.0"\nedition="2024"\n');
  put(join(main, "src/lib.rs"), "");
  git(main, "add", ".");
  git(main, "commit", "-qm", "first");
  git(main, "worktree", "add", "-q", "-b", "topic", tree);
  const target = join(tree, "target");
  const modules = join(tree, "web/node_modules");
  put(join(target, "CACHEDIR.TAG"));
  put(join(target, ".rustc_info.json"), "{}");
  put(join(modules, ".modules.yaml"));
  return { main, tree, git, tidy, target, modules, dir, env };
}

test("list sizes and merge status without clearing, even with --clear", t => {
  const { main, tree, tidy, git, modules, target } = setup(t);
  git(tree, "commit", "--allow-empty", "-qm", "local");
  const list = tidy();
  assert.match(list, new RegExp(`main .*${TRUNK} .*merged into ${TRUNK}`));
  assert.match(list, new RegExp(`a copy .*topic .*not merged into ${TRUNK}`));
  assert.match(list, /Cache total 0 KiB/);
  assert.match(list, /target +[1-9]\d* KiB/);
  assert.match(list, /web\/node_modules +[1-9]\d* KiB/);
  assert.match(tidy("--clear", tree), /does not wait for a running build/);
  assert(existsSync(target) && existsSync(modules) && existsSync(main));
});

test("only named worktrees lose Cargo and pnpm caches, even with redirected Cargo paths", t => {
  const { tree, main, tidy, modules, target, dir, env } = setup(t);
  const external = join(dir, "outside");
  env.CARGO_TARGET_DIR = env.CARGO_BUILD_BUILD_DIR = external;
  put(join(external, "keep"));
  put(join(tree, "web/dist/index.html"));
  put(join(main, "node_modules/.modules.yaml"));
  put(join(tree, ".cargo/config.toml"), '[build]\nbuild-dir = "../outside"\n');
  tidy("--clear", tree, "--go");
  assert(!existsSync(target) && !existsSync(modules));
  for (const path of [join(external, "keep"), join(tree, "web/dist/index.html"), join(main, "node_modules/.modules.yaml")])
    assert(existsSync(path), path);
  put(join(tree, "node_modules/.modules.yaml"));
  tidy("--clear", tree, "--clear", main, "--go");
  for (const path of [tree, main]) assert(!existsSync(join(path, "node_modules")));
});

for (const file of ["target/CACHEDIR.TAG", "target/.rustc_info.json", "web/node_modules/.modules.yaml"]) {
  test("missing or linked marker keeps " + file, t => {
    const { tree, tidy } = setup(t);
    const marker = join(tree, file);
    rmSync(marker);
    tidy("--clear", tree, "--go");
    assert(existsSync(dirname(marker)));
    symlinkSync(join(tree, "Cargo.toml"), marker);
    tidy("--clear", tree, "--go");
    assert(existsSync(marker));
  });
}

test("linked cache or parent stays", t => {
  const { tree, target, dir, tidy } = setup(t);
  const outside = join(dir, "external");
  for (const file of ["CACHEDIR.TAG", ".rustc_info.json", "node_modules/.modules.yaml"]) put(join(outside, file));
  for (const path of [target, join(tree, "web")]) {
    rmSync(path, { recursive: true });
    symlinkSync(outside, path);
  }
  tidy("--clear", tree, "--go");
  assert(existsSync(join(target, "CACHEDIR.TAG")));
  assert(existsSync(join(tree, "web/node_modules/.modules.yaml")));
});

test("a cache that holds another worktree stays", t => {
  const { tree, target, modules, git, tidy } = setup(t);
  for (const cache of [target, modules]) {
    git(tree, "worktree", "add", "-q", "--detach", join(cache, "inner"));
    put(join(cache, "inner/own.txt"));
  }
  assert.match(tidy("--clear", tree, "--go"), /Keep target holds a checkout\n +Keep web\/node_modules holds a checkout/);
  for (const cache of [target, modules]) assert(existsSync(join(cache, "inner/own.txt")));
});

test("a cache that is a worktree stays, and one whose worktree has moved goes", t => {
  const { tree, target, modules, git, tidy, dir } = setup(t);
  const root = join(tree, "node_modules");
  git(tree, "worktree", "add", "-q", "--detach", root);
  put(join(root, ".modules.yaml"));
  git(tree, "worktree", "add", "-q", "--detach", join(target, "inner"));
  renameSync(join(target, "inner"), join(dir, "moved"));
  assert.match(tidy("--clear", tree, "--go"), /Keep node_modules holds a checkout/);
  assert(existsSync(join(root, ".git")) && existsSync(join(dir, "moved/.git")));
  assert(!existsSync(target) && !existsSync(modules));
});

test("a checkout of another repository in a cache stays", t => {
  const { tree, target, modules, git, tidy, dir } = setup(t);
  const other = join(dir, "other");
  git(dir, "init", "-qb", TRUNK, other);
  git(other, "-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "--allow-empty", "-qm", "first");
  git(other, "worktree", "add", "-q", "--detach", join(target, "deep/inner"));
  git(dir, "clone", "-q", other, join(modules, "copy"));
  renameSync(join(modules, "copy/.git"), join(modules, "copy/.GIT"));
  tidy("--clear", tree, "--go");
  assert(existsSync(join(target, "deep/inner/.git")) && existsSync(join(modules, "copy/.GIT")));
});

test("a cache in a folder that is a repository of its own stays", t => {
  const { tree, modules, git, tidy } = setup(t);
  git(tree, "init", "-q", "web");
  assert.match(tidy("--clear", tree, "--go"), /Keep web\/node_modules part of another repository/);
  assert(existsSync(modules));
});

test("a file that only the last commit has keeps its cache", t => {
  const { tree, target, git, tidy } = setup(t);
  put(join(target, "own"));
  git(tree, "add", "-f", "target/own");
  git(tree, "commit", "-qm", "own");
  git(tree, "rm", "-q", "--cached", "target/own");
  assert.match(tidy("--clear", tree, "--go"), /Keep target tracked files/);
  assert(existsSync(join(target, "own")));
});

test("a disk with less than nothing free still gets a number", t => {
  const { tree, tidy, dir, env } = setup(t);
  put(join(dir, "bin/df"), "#!/bin/sh\necho /dev/a 5 6 -123 104% /\n");
  chmodSync(join(dir, "bin/df"), 0o755);
  env.PATH = join(dir, "bin") + ":" + env.PATH;
  assert.match(tidy("--clear", tree, "--go"), /Freed 0 KiB/);
});

test("other capitals do not hide a worktree or a tracked file", t => {
  const { tree, target, modules, git, tidy } = setup(t);
  // Only a disk like a Mac's has one folder for both names.
  if (existsSync(join(tree, "TARGET"))) {
    git(tree, "worktree", "add", "-q", "--detach", join(tree, "TARGET/inner"));
    renameSync(modules, join(tree, "web/Node_Modules"));
    assert.match(tidy("--clear", tree, "--go"), /Keep target holds a checkout\n +Keep web\/node_modules link/);
    renameSync(join(tree, "web/Node_Modules"), modules);
  }
  const blob = execFileSync("git", ["hash-object", "-w", "Cargo.toml"], { cwd: tree, encoding: "utf8" }).trim();
  for (const name of ["Node_Modules", "node_module\u017f"]) {
    const own = "web/" + name + "/own";
    git(tree, "update-index", "--add", "--cacheinfo", "100644," + blob + "," + own);
    assert.match(tidy("--clear", tree, "--go"), /Keep web\/node_modules tracked files/);
    git(tree, "update-index", "--force-remove", own);
  }
  assert(existsSync(modules));
});

test("unignored and tracked caches stay, and no implicit selection", t => {
  const { tree, target, modules, git, tidy } = setup(t);
  for (const args of [["--go"], ["--all", "--go"], ["--done"], ["--remove", tree], ["--clear", target, "--go"]])
    assert.throws(() => tidy(...args));
  git(tree, "add", "-f", "target/CACHEDIR.TAG");
  put(join(tree, ".gitignore"), "/target/\n");
  tidy("--clear", tree, "--go");
  assert(existsSync(target) && existsSync(modules));
});

// Exit 42 stands for a check that went on to its first command.
function startCheck(disks, release, ...flags) {
  const source = `
    import fs from "node:fs";
    import os from "node:os";
    import cp from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    const { existsSync } = fs;
    const disks = ${JSON.stringify(disks)};
    fs.existsSync = path => path === "/mnt/c" ? "c" in disks : existsSync(path);
    os.release = () => ${JSON.stringify(release)};
    cp.execFileSync = (command, args) => {
      if (command !== "df") process.exit(42);
      const free = (args.at(-1) === "/mnt/c" ? disks.c : disks.own) * 2 ** 20;
      return "Filesystem 1024-blocks Used Available Capacity Mounted on\\na disk 5 6 " + free + " 78% /a place\\n";
    };
    syncBuiltinESMExports();
  `;
  const preload = "data:text/javascript," + encodeURIComponent(source);
  const check = fileURLToPath(new URL("check.mjs", import.meta.url));
  return spawnSync(process.execPath, ["--import", preload, check, ...flags], { encoding: "utf8" });
}

for (const flags of [[], ["--changed"]]) test("disk thresholds for " + (flags[0] ?? "full checks"), () => {
  for (const gb of [-3, 9, 10, 24, 25]) {
    const r = startCheck({ own: gb }, "27.2.0", ...flags);
    assert.equal(r.status, gb < 10 ? 73 : 42, r.stderr);
    assert.equal(r.stderr.split("\n").filter(Boolean).length, gb < 25 ? 1 : 0);
  }
});

test("under WSL the disk of Windows counts too, and nowhere else", () => {
  const wsl = "6.6.87.2-microsoft-standard-WSL2";
  for (const [disks, release, status, says] of [
    [{ own: 900, c: 9 }, wsl, 73, /^Only 9 GB free on C:/],
    [{ own: 900, c: 24 }, wsl, 42, /^Only 24 GB free on C:/],
    [{ own: 9, c: 900 }, wsl, 73, /^Only 9 GB free\./],
    [{ own: 900, c: 900 }, wsl, 42, /^$/],
    [{ own: 900 }, wsl, 42, /^$/],
    [{ own: 900, c: 9 }, "6.8.0-generic", 42, /^$/],
  ]) {
    const r = startCheck(disks, release);
    assert.equal(r.status, status, r.stderr);
    assert.match(r.stderr, says);
  }
});
