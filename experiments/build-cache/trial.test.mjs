import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { hostCopies, rustCopies } from "./divide.mjs";
import { estimate, finish, runs } from "./estimate.mjs";
import { edits, replaceOnce, restore } from "./trial.mjs";

const read = path => readFileSync(path, "utf8");

test("the trial can only start on its branch and publishes no artifact", () => {
  const workflow = read(".github/workflows/build-cache-trial.yml");
  assert.match(workflow, /^on:\n  push:\n    branches: \[o\/build-cache-trial\]\npermissions:\n  contents: read\ncache-mode: none\n/m);
  assert.doesNotMatch(workflow, /secrets|github\.token|artifact@|self-hosted|workflow_dispatch|pull_request/);
  assert.deepEqual([...workflow.matchAll(/uses: (.+?)@([a-f0-9]{40}) /g)].map(m => m[1]), ["actions/cache/save", "actions/cache/restore"]);
  assert.deepEqual(workflow.match(/cache-mode: .+/g), ["cache-mode: none", "cache-mode: write-only", "cache-mode: read"]);
  assert.equal(workflow.match(/runs-on: ubuntu-24.04/g).length, 2);
  assert.doesNotMatch(workflow, /^  split:|trial\.mjs split/m);
  assert.deepEqual(workflow.match(/max-parallel: .+/g), ["max-parallel: 5"]);
});

test("each source edit is unique and leaves a marker", () => {
  for (const [key, [file, before, after]] of Object.entries(edits)) {
    assert.ok(replaceOnce(read(file), before, after).includes("trial-" + key));
    assert.throws(() => replaceOnce(read(file) + before, before, after));
  }
});

test("only an exact, verified archive leaves a target", t => {
  const root = mkdtempSync(join(tmpdir(), "cache-trial-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const path = join(root, "archive"), target = join(root, "target"), file = join(target, "product");
  mkdirSync(target);
  writeFileSync(file, "seed");
  execFileSync("tar", ["-cf", path, "-C", root, "target"]);
  const data = readFileSync(path);
  for (const [expected, hit, outcome] of [["x", false, "miss"], ["", true, "miss"], ["wrong", true, "bad digest"], ["x", true, "hit"]]) {
    writeFileSync(path, data);
    assert.equal(restore(path, expected, hit, target, () => "x"), outcome);
    assert.equal(existsSync(file), outcome === "hit");
    assert.equal(existsSync(path), false);
  }
  assert.equal(read(file), "seed");
  assert.equal(restore(path, "x", true, target), "miss");
  writeFileSync(path, data);
  assert.match(restore(path, "x", true, target, () => { throw new Error("disk error"); }), /^unusable/);
  assert.equal(existsSync(target), false);
});

test("measured assignment spreads expensive copies and preserves the Rust inventory", () => {
  const all = Array.from({ length: 100 }, (_, is) => ({ key: String(is), is }));
  const grouped = Array.from({ length: 12 }, (_, i) => rustCopies(all, 5, { at: i + 1, of: 12 }, () => false, item => item.is === 0 ? 400 : 2));
  assert.equal(grouped.filter(group => group.some(item => item.is === 0)).length, 5);
  assert.deepEqual(grouped.flat().map(t => t.key).sort(), all.flatMap(t => Array(5).fill(t.key)).sort());
});

test("only the measured Host repeat is spread over all five parts", () => {
  const all = ["desktop", "phone"].map(project => ({ test: { file: "web/tests/host/requests.spec.ts", line: 125, project } }));
  const parts = Array.from({ length: 5 }, () => all.flatMap(i => Array(hostCopies(all, 10, { of: 5 })).fill(i.test.project)));
  assert.deepEqual(parts.flat().sort(), all.flatMap(i => Array(10).fill(i.test.project)).sort());
  assert.throws(() => hostCopies(all.slice(1), 10, { of: 5 }));
});

test("all three recorded paths reproduce their totals, including retries and the two joins", () => {
  assert.deepEqual(runs.map(run => finish(run, run.rust.map(r => r[0]), run.host.map(r => r[0]))), [1736, 1346, 1505]);
  assert.deepEqual(runs.map(run => Math.round(estimate(run).saving)), [97, 0, 119]);
  const last = runs[2];
  assert.equal(finish(last, [1], [1]), last.macEnd + last.decisionTail);
  assert.equal(finish({ ...last, macEnd: 0 }, [1], [1]), last.otherEnd + last.resultTail + last.decisionTail);
  assert.equal(finish(last, [1], [1000]), last.buildEnd + 1000 + last.resultTail + last.decisionTail);
});
