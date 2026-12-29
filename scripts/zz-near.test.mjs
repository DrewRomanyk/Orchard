// Guards nothing: a trial that is never merged.
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
test("near", () => {
  assert.equal(spawnSync("pnpm", ["--dir", "web", "install", "--frozen-lockfile"], { stdio: "ignore" }).status, 0);
  const { stdout, stderr, status } = spawnSync("python3", ["scripts/zz-near.py"], { encoding: "utf8", maxBuffer: 1 << 28 });
  console.log(stdout + stderr);
  assert.equal(status, 0);
});
