import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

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
  git(main, "init", "-qb", "next");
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
  assert.match(list, /main .*next .*merged into next/);
  assert.match(list, /a copy .*topic .*not merged into next/);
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

test("unignored and tracked caches stay, and no implicit selection", t => {
  const { tree, target, modules, git, tidy } = setup(t);
  for (const args of [["--go"], ["--all", "--go"], ["--done"], ["--remove", tree], ["--clear", target, "--go"]])
    assert.throws(() => tidy(...args));
  git(tree, "add", "-f", "target/CACHEDIR.TAG");
  put(join(tree, ".gitignore"), "/target/\n");
  tidy("--clear", tree, "--go");
  assert(existsSync(target) && existsSync(modules));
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
