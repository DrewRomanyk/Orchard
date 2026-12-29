// Guards nothing
// node --test scripts/wait.test.mjs
// Whoever waits for a check hears how it ended, once it did, and asks little until then. GitHub is played here.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url)), [SHA, NEXT] = ["a", "b"].map(one => one.repeat(40));
let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "orchard-wait-")); mkdirSync(join(root, "bin")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** Says of each path what comes next, and the last of it again and again. Nothing is an answer that did not come. */
function gitHub(file) {
  const fs = process.getBuiltinModule("node:fs"), hub = JSON.parse(fs.readFileSync(file, "utf8")), path = process.argv.find(one => one.startsWith("repos/")), kind = Object.keys(hub.says).find(one => path.includes(one)), its = hub.says[kind];
  const said = its?.length > 1 ? its.shift() : its?.[0];
  hub.asked.push(path);
  fs.writeFileSync(file, JSON.stringify(hub));
  if (said === undefined) { console.error("gh: Not Found (HTTP 404)"); process.exit(1); }
  console.log(`HTTP/2.0 200 OK\r\n\r\n${JSON.stringify(said)}`);
}
function waits(says, ...args) {
  const file = join(root, "hub.json"), gh = join(root, "bin/gh");
  writeFileSync(file, JSON.stringify({ says, asked: [] }));
  writeFileSync(gh, `#!${process.execPath}\n(${gitHub})(${JSON.stringify(file)});\n`);
  chmodSync(gh, 0o755);
  const quick = `data:text/javascript,import timers from "node:timers/promises"; import { syncBuiltinESMExports } from "node:module"; const real = timers.setTimeout; timers.setTimeout = ms => real(ms / 1000); syncBuiltinESMExports();`;
  const child = spawn(process.execPath, ["--import", quick, "scripts/wait.mjs", ...args], { cwd: ROOT, env: { ...process.env, HOME: root, PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}` } });
  let said = "";
  for (const out of [child.stdout, child.stderr]) out.on("data", part => said += part);
  return new Promise(done => child.on("close", code => done({ code, said, asked: JSON.parse(readFileSync(file, "utf8")).asked })));
}
const pull = (sha, more) => ({ state: "open", merged: false, head: { sha }, ...more }), linux = (state, description = state) => ({ context: "Linux", state, description, target_url: "https://x/1" });

test("a check that began once more has not ended, and what it says at the end counts, also of a commit that came meanwhile", async () => {
  const its = await waits({ "/pulls/7": [pull(SHA), pull(SHA), pull(SHA), pull(NEXT)], [SHA]: [[], [], [linux("pending"), linux("success", "an old one")]], [NEXT]: [[{ context: "Mac", state: "failure" }, linux("success", "Passed the quick check")]] }, "pull", "7");
  assert.deepEqual([its.code, its.said], [0, "Nobody checks #7 at aaaaaaa yet. Is it a draft?\n#7 at bbbbbbb: Passed the quick check\n"]);
  assert.equal(its.asked.length, 8);
});

test("only a pass ends with 0", async () => {
  const of = (state, more) => waits({ "/pulls/7": [pull(SHA, more)], [SHA]: [[linux(state, "Red\x1b[2J: a_test")]] }, "pull", "7");
  const [red, none, merged, closed] = [await of("failure"), await of("error"), await of("success", { state: "closed", merged: true }), await of("success", { state: "closed" })];
  assert.deepEqual([red.code, red.said], [1, "#7 at aaaaaaa: Red: a_test\nhttps://x/1\n"], "and nothing in it steers a terminal");
  assert.deepEqual([none.code, merged.code, closed.code], [3, 3, 3]);
  assert.match(merged.said + closed.said, /^#7 is merged.*\n#7 is closed/);
});

test("a run has ended once GitHub says so, and one that was stopped is no pass", async () => {
  const of = conclusion => waits({ "/actions/runs/9": [{ status: "queued" }, { status: "in_progress" }, { status: "completed", conclusion, name: "Check", html_url: "https://x/9" }] }, "run", "9");
  const [good, red, cut] = [await of("success"), await of("failure"), await of("cancelled")];
  assert.deepEqual([good.code, red.code, cut.code], [0, 1, 3]);
  assert.equal(good.said, 'Check ended with "success".\nhttps://x/9\n');
  assert.equal(good.asked.length, 3);
});

test("without an answer there is no result, and nothing is asked for a wrong order", async () => {
  const lost = await waits({}, "run", "9");
  assert.equal(lost.code, 3);
  assert.match(lost.said, /^NO RESULT, because GitHub did not answer: gh: Not Found/);
  for (const args of [[], ["pull"], ["pull", "x"], ["run", "1/../2"], ["other", "1"], ["run", "1", "2"]]) {
    const { code, asked } = await waits({}, ...args);
    assert.deepEqual([code, asked], [2, []], args.join(" "));
  }
});
