// Guards nothing
// node --test scripts/wait.test.mjs
// Whoever waits for a check hears how it ended, once it did, and asks little until then. GitHub is played here.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { askerOf } from "./github/asks.mjs";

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
  if (said?.refused !== undefined) { console.log(`HTTP/2.0 403 Forbidden\r\nRetry-After: ${said.refused}\r\n\r\n{}`); console.error("gh: API rate limit exceeded (HTTP 403)"); process.exit(1); }
  if (said === undefined) { console.error("gh: Not Found (HTTP 404)"); process.exit(1); }
  console.log(`HTTP/2.0 200 OK\r\n${hub.left ? `X-Ratelimit-Limit: 5000\r\nX-Ratelimit-Remaining: ${hub.left}\r\nX-Ratelimit-Reset: ${Math.floor(Date.now() / 1000) + 3600}\r\n` : ""}\r\n${JSON.stringify(said)}`);
}
const ORIGIN = spawnSync("git", ["config", "--get", "remote.origin.url"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
/** `paused` has how long each pause would have been, in milliseconds. `heard` is what another script of this computer asked a moment ago. */
function waits({ left, heard = {}, isClosed, ...says }, ...args) {
  const file = join(root, "hub.json"), gh = join(root, "bin/gh"), pauses = join(root, "pauses"), home = mkdtempSync(join(root, "home-"));
  writeFileSync(file, JSON.stringify({ says, left, asked: [] }));
  writeFileSync(gh, `#!${process.execPath}\n(${gitHub})(${JSON.stringify(file)});\n`);
  chmodSync(gh, 0o755);
  writeFileSync(pauses, "");
  if (isClosed) writeFileSync(join(home, ".cache"), "no folder");
  for (const [path, said] of Object.entries(heard)) askerOf(() => `HTTP/2.0 200 OK\r\n\r\n${JSON.stringify(said)}`, join(home, ".cache/orchard/tries/asked"), ORIGIN).get(path);
  const quick = `data:text/javascript,import timers from "node:timers/promises"; import { appendFileSync } from "node:fs"; import { syncBuiltinESMExports } from "node:module"; const real = timers.setTimeout; timers.setTimeout = (ms) => { appendFileSync(${JSON.stringify(pauses)}, ms + " "); return real(ms / 1000); }; syncBuiltinESMExports();`;
  const child = spawn(process.execPath, ["--import", quick, "scripts/wait.mjs", ...args], { cwd: ROOT, env: { ...process.env, HOME: home, PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}` } });
  let said = "";
  for (const out of [child.stdout, child.stderr]) out.on("data", part => said += part);
  return new Promise(done => child.on("close", code => done({ code, said, asked: JSON.parse(readFileSync(file, "utf8")).asked, paused: readFileSync(pauses, "utf8").split(" ").filter(Boolean).map(Number) })));
}
const pull = (sha, more) => ({ state: "open", merged: false, mergeable: true, head: { sha }, ...more }), linux = (state, description = state, run = 1) => ({ context: "Linux", state, description, target_url: run ? `https://x/actions/runs/${run}` : null });
const runs = (...all) => ({ workflow_runs: all.map(status => ({ status, path: ".github/workflows/github.yml" })) });
/** What GitHub says of a commit: its runs, and what they left at it. */
const at = (sha, its, statuses) => ({ [`head_sha=${sha}`]: its, [`${sha}/statuses`]: statuses });

test("a check that began once more has not ended, and what it says at the end counts, also of a commit that came meanwhile", async () => {
  const its = await waits({ "/pulls/7": [pull(SHA), pull(SHA), pull(SHA), pull(NEXT)], ...at(SHA, [runs(), runs("queued"), runs("in_progress")], [[], [], [linux("pending"), linux("success", "an old one")]]), ...at(NEXT, [runs("completed")], [[{ context: "Mac", state: "failure" }, linux("success", "Passed the quick check")]]) }, "pull", "7");
  assert.deepEqual([its.code, its.said], [0, "#7 at bbbbbbb: Passed the quick check\n"]);
  assert.equal(its.asked.length, 15, "four looks, and a last one whether that is still so");
  assert(its.asked[1].includes("head_sha=") && its.asked[2].includes("/statuses"), "a run writes its status before it ends, so whoever sees its end has to look for that afterwards");
  assert.deepEqual(its.paused, [30_000, 30_000, 30_000]);
});

test("only a pass ends with 0", async () => {
  const of = (state, more) => waits({ "/pulls/7": [pull(SHA, more)], ...at(SHA, [runs("completed")], [[linux(state, "Red\x1b[2J: a_test")]]) }, "pull", "7");
  const red = await of("failure"), none = await of("error"), merged = await of("success", { state: "closed", merged: true }), closed = await of("success", { state: "closed" });
  assert.deepEqual([red.code, red.said], [1, "#7 at aaaaaaa: Red: a_test\nhttps://x/actions/runs/1\n"], "and nothing in it steers a terminal");
  assert.deepEqual([none.code, merged.code, closed.code], [3, 3, 3]);
  assert.match(merged.said + closed.said, /^#7 is merged.*\n#7 is closed/);
});

test("nobody waits for good for a check that nobody runs", async () => {
  // Two whose computer was lost: the run ended, or is gone, and its mark still says "pending".
  const lost = await waits({ "/pulls/7": [pull(SHA)], ...at(SHA, [runs("completed")], [[linux("pending", "The check runs", 0)]]) }, "pull", "7");
  const gone = await waits({ "/pulls/7": [pull(SHA)], ...at(SHA, [runs()], [[linux("pending", "Runs")]]) }, "pull", "7");
  assert.deepEqual([gone.code, gone.paused.length], [3, 10], "GitHub does not name its run any more");
  assert.deepEqual([lost.code, lost.said, lost.paused], [3, "NO RESULT: no check of #7 at aaaaaaa runs any more. The last one said: The check runs\n", Array(10).fill(30_000)]);
  const conflict = await waits({ "/pulls/7": [pull(SHA, { mergeable: false })], ...at(SHA, [runs()], [[]]) }, "pull", "7");
  assert.deepEqual([conflict.code, conflict.paused], [3, []]);
  assert.match(conflict.said, /has a conflict/);
  const none = await waits({ "/pulls/7": [pull(SHA)], ...at(SHA, [runs()], [[]]) }, "pull", "7");
  assert.deepEqual([none.code, none.said, none.paused.length], [3, "NO RESULT: nobody checks #7 at aaaaaaa.\n", 10]);
  // It can take a while until one begins, and one that plays may take as long as it wants, also beside a conflict that came later.
  const late = await waits({ "/pulls/7": [pull(SHA, { mergeable: false })], ...at(SHA, [...Array(15).fill(runs("completed", "in_progress")), runs("completed")], [...Array(15).fill([linux("pending")]), [linux("success")]]) }, "pull", "7");
  assert.deepEqual([late.code, late.paused.length], [0, 15]);
  // Each commit has as many looks.
  const other2 = await waits({ "/pulls/7": [...Array(8).fill(pull(SHA)), pull(NEXT)], ...at(SHA, [runs()], [[]]), ...at(NEXT, [runs()], [[]]) }, "pull", "7");
  assert.deepEqual([other2.code, other2.paused.length], [3, 18]);
  // Another workflow is no check.
  const other = await waits({ "/pulls/7": [pull(SHA)], ...at(SHA, [{ workflow_runs: [{ status: "in_progress", path: ".github/workflows/try.yml" }] }], [[]]) }, "pull", "7");
  assert.equal(other.code, 3);
});

test("a draft without the label has no result at once, and one with it is waited for like any other", async () => {
  const labels = (...names) => names.map(name => ({ name })), of = (more, its, statuses) => waits({ "/pulls/7": [pull(SHA, { draft: true, labels: [], ...more })], ...at(SHA, its, statuses) }, "pull", "7");
  const SAYS = 'NO RESULT: #7 at aaaaaaa is a draft without the label "check", so nobody checks it.';
  // GitHub skipped its check, which is a run that ended.
  for (const [its, statuses, more, name] of [[runs("completed"), [], {}, ""], [runs(), [], {}, ""], [runs("completed"), [linux("pending", "The check runs")], {}, " The last check said: The check runs"], [runs("completed"), [], { labels: labels("other", "checked") }, ""]]) {
    const { code, said, paused } = await of(more, [its], [statuses]);
    assert.deepEqual([code, said, paused], [3, `${SAYS}${name}\n`, []]);
  }
  // What was checked, or still is, counts all the same.
  for (const [more, its, paused] of [[{}, [runs("completed")], 0], [{}, [runs("in_progress"), runs("completed")], 1], [{ labels: labels("other", "check") }, [runs("completed"), runs("completed"), runs("queued"), runs("completed")], 3]]) {
    const { code, said, paused: pauses } = await of(more, its, its.map((_, at) => at === its.length - 1 ? [linux("success", "Passed")] : []));
    assert.deepEqual([code, said, pauses.length], [0, "#7 at aaaaaaa: Passed\n", paused]);
  }
  const ready = await of({ draft: false }, [runs("completed"), runs("queued"), runs("completed")], [[], [], [linux("success", "Passed")]]);
  assert.equal(ready.code, 0, ready.said);
});

test("a check that is about to begin is waited for, whatever an older one left at the commit", async () => {
  const older = linux("pending", "The check runs", 0), passed = linux("success", "Passed"), open = { ...runs("in_progress").workflow_runs[0], path: ".github/workflows/check.yml" };
  for (const [name, its, statuses] of [
    ["one that was lost and is asked for again", [runs("completed"), runs("completed"), runs("queued", "completed"), runs("completed")], [[older], [older], [older], [passed]]],
    ["a red one that is asked for again", [runs("queued", "completed"), runs("in_progress", "completed"), runs("completed")], [[linux("failure", "Red")], [linux("failure", "Red")], [passed]]],
    ["one that took the place of another", [runs("pending", "completed"), runs("completed")], [[linux("error", "No result: a newer one")], [passed]]],
    ["on a computer of the owner", [{ workflow_runs: [open] }, runs("completed")], [[linux("failure", "Red")], [passed]]],
  ]) {
    const { code, said } = await waits({ "/pulls/7": [pull(SHA)], ...at(SHA, its, statuses) }, "pull", "7");
    assert.deepEqual([code, said], [0, "#7 at aaaaaaa: Passed\n"], name);
  }
  // Right after a push GitHub does not know yet whether there is a conflict.
  const early = await waits({ "/pulls/7": [pull(SHA, { mergeable: null }), pull(SHA, { mergeable: null }), pull(SHA)], ...at(SHA, [runs(), runs(), runs("completed")], [[], [], [passed]]) }, "pull", "7");
  assert.deepEqual([early.code, early.paused.length], [0, 2], early.said);
});

test("a pause in the middle of a look begins it again, so nothing passes that somebody pushed over meanwhile", async () => {
  const its = await waits({ "/pulls/7": [pull(SHA), pull(SHA), pull(NEXT)], ...at(SHA, [runs("completed")], [[linux("success", "Passed")], { refused: 1800 }]), ...at(NEXT, [runs("completed")], [[linux("failure", "Red")]]) }, "pull", "7");
  assert.equal(its.code, 1, its.said);
  assert.match(its.said, /^GitHub takes no more questions for now\. This asks again at \d\d:\d\d\.\n#7 at bbbbbbb: Red\n/);
  assert.equal(its.paused.reduce((one, other) => one + other), 1_800_000);
});

test("a run has ended once GitHub says so, and one that was stopped is no pass", async () => {
  const of = conclusion => waits({ "/actions/runs/9": [{ status: "queued" }, { status: "in_progress" }, { status: "completed", conclusion, name: "Pages", path: ".github/workflows/pages.yml", head_sha: SHA, html_url: "https://x/9" }] }, "run", "9");
  const good = await of("success"), red = await of("failure"), cut = await of("cancelled");
  assert.deepEqual([good.code, red.code, cut.code], [0, 1, 3]);
  assert.equal(good.said, 'Pages ended with "success".\nhttps://x/9\n');
  assert.deepEqual([good.asked.length, good.paused.length], [4, 2]);
});

test("a run of a check or a try can be green although nothing passed, so its mark is no pass", async () => {
  const of = (path, ...statuses) => waits({ "/actions/runs/9": [{ status: "completed", conclusion: "success", name: "Checks", path: `.github/workflows/${path}.yml`, head_sha: SHA, html_url: "https://x/9" }], [`${SHA}/statuses`]: [statuses] }, "run", "9");
  // The last one is of a run whose number begins with the same digits.
  for (const [code, path, ...statuses] of [[0, "github", linux("success", "Passed", 8), linux("success", "Passed", 9)], [0, "check", linux("success", "Passed", "9/attempts/2")], [1, "github", linux("failure", "Red", 9), linux("success", "Passed", 8)], [3, "github", linux("pending", "Not checked, because it is a draft.", 0)], [3, "github", linux("success", "Passed", 91)], [3, "github"], [3, "try", linux("success", "Passed", 9)]]) {
    const its = await of(path, ...statuses);
    assert.equal(its.code, code, `${path} ${JSON.stringify(statuses)}: ${its.said}`);
    if (code === 3) assert.match(its.said, /^NO RESULT|^The try ended\. Only its log says how/);
  }
});

test("a run that was started again has no result by what its earlier attempt left", async () => {
  const of = (...statuses) => waits({ "/actions/runs/9": [{ status: "completed", conclusion: "failure", name: "Checks", path: ".github/workflows/github.yml", head_sha: SHA, html_url: "https://x/9", run_started_at: "2026-12-29T10:00:00Z" }], [`${SHA}/statuses`]: [statuses] }, "run", "9");
  const before = { ...linux("success", "Passed", 9), created_at: "2026-12-29T09:30:00Z" }, after = { ...linux("failure", "Red", 9), created_at: "2026-12-29T10:20:00Z" };
  assert.deepEqual([(await of(before)).code, (await of(after, before)).code], [3, 1]);
});

test("what another script heard is enough to go on waiting, and not to say how it ended", async () => {
  const path = "repos/{owner}/{repo}/actions/runs/9", open = { status: "in_progress" }, done = { status: "completed", conclusion: "success", name: "Pages", path: ".github/workflows/pages.yml", head_sha: SHA, html_url: "https://x/9" };
  const goes = await waits({ heard: { [path]: open }, "/actions/runs/9": [done] }, "run", "9");
  assert.deepEqual([goes.code, goes.paused.length, goes.asked.length], [0, 1, 2]);
  const again = await waits({ heard: { [path]: done }, "/actions/runs/9": [open, open, { ...done, conclusion: "failure" }] }, "run", "9");
  assert.equal(again.code, 1, "it began once more since");
});

test("with few questions left it looks less often", async () => {
  const { code, paused } = await waits({ left: 950, "/actions/runs/9": [{ status: "in_progress" }, { status: "completed", conclusion: "success", path: "x", head_sha: SHA }] }, "run", "9");
  assert.deepEqual([code, paused.length], [0, 4], "two minutes");
});

test("without an answer there is no result, and nothing is asked for a wrong order", async () => {
  const lost = await waits({}, "run", "9");
  assert.equal(lost.code, 3);
  assert.match(lost.said, /^NO RESULT, because GitHub did not answer: gh: Not Found/);
  const closed = await waits({ isClosed: true, "/actions/runs/9": [{ status: "completed", conclusion: "success" }] }, "run", "9");
  assert.equal(closed.code, 3, `one that can keep nothing has no result, and no check failed: ${closed.said}`);
  for (const args of [[], ["pull"], ["pull", "x"], ["run", "1/../2"], ["other", "1"], ["run", "1", "2"]]) {
    const { code, asked } = await waits({}, ...args);
    assert.deepEqual([code, asked], [2, []], args.join(" "));
  }
});
