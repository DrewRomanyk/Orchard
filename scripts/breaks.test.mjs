// Guards nothing: this is on a throwaway branch and never goes to main. It breaks one rule of #374 after another and
// fails for each that no test notices. Name a part, such as "part 1 of": GitHub gives twenty minutes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";

const all = JSON.parse(readFileSync("scripts/breaks.json", "utf8")), SIZE = 9;
const first = ["--lib", "--test", "several-changes", "--test", "hold-a-merge"];
const then = ["--test", "a-right-to-open", "--test", "optional-phases", "--test", "wait-for-others", "--test", "lead-accepts", "--test", "who-accepts", "--test", "act-only-once", "--test", "accept-a-list"];
const play = (tests) => {
  const { status, stdout, stderr } = spawnSync("cargo", ["test", "--locked", "-p", "orchard-store", "-p", "orchard-core", "--no-fail-fast", ...tests, "--", "--skip", "an_opening_asks_for_the_columns"], { encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, CARGO_INCREMENTAL: "1" } });
  const failed = [...stdout.matchAll(/^test (\S+) \.\.\. FAILED$/gm)].map(([, name]) => name);
  return { status, failed, said: stderr.slice(-1500) };
};
const parts = Math.ceil(all.length / SIZE);
// Else a test that fails anyway would look like one that noticed. This also builds what all of the others need.
for (let part = 1; part <= parts; part++) test(`part ${part} of ${parts} nothing is broken`, () => {
  for (const found of [play(first), play(then)]) assert.equal(found.status, 0, `${found.failed} ${found.said}`);
});
all.forEach(({ file, line, old, new: now }, n) => {
  test(`part ${Math.floor(n / SIZE) + 1} of ${parts} rule ${n} ${file} ${line}`, () => {
    const path = file, whole = readFileSync(path, "utf8"), lines = whole.split("\n");
    assert.ok(lines[line - 1].includes(old), "the place");
    lines[line - 1] = lines[line - 1].replace(old, () => now);
    writeFileSync(path, lines.join("\n"));
    try {
      let found = play(first);
      if (found.status === 0) found = play(then);
      const say = found.status === 0 ? "NOBODY NOTICED" : found.failed.join(", ") || `DOES NOT BUILD ${found.said}`;
      console.log(`RULE ${n} ${file}:${line} ${JSON.stringify(old)} -> ${say}`);
      assert.ok(found.failed.length > 0, say);
    } finally { writeFileSync(path, whole); }
  });
});
