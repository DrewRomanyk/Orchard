// Guards rights: what GitHub's Macs say counts for a merge, so only the scripts of main say it, and only of what ran
// node --test scripts/github/mac.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isDivided, kindOf, readPart, share } from "../divide.mjs";
import { TRUNK } from "../trunk.mjs";
import { partsOf, result, SHARES, UNPROTECTED, WITHOUT, wrongUntried } from "./mac.mjs";

const SHA = "a".repeat(40), OLD = "b".repeat(40), SCRIPT = fileURLToPath(new URL("mac.mjs", import.meta.url));
const NAMES = ["Repository", "Format", "Rust: build the Mac's part", "Rust: the Mac's part", "Rust: lint", "Script: what a Mac does otherwise", "Browser: test:panel --grep @mac"], RUST = NAMES[3];
const planOf = names => ({ commit: SHA, since: SHA, guarded: [], began: Date.now() - 720_000, steps: names.map(name => ({ name, kind: kindOf(name), seconds: 0 })) }), plan = planOf(NAMES);
const TESTS = Array.from({ length: 10 }, (_, at) => `crates/a.rs test_${at}`);
/** What each part puts down if all is well. */
const good = () => [...new Set(SHARES.flatMap(one => partsOf(one, plan)))].map((text) => {
  const part = readPart(text);
  return { commit: SHA, since: SHA, part: text, what: "the Mac's part", everyStep: NAMES, guarded: [], leftOut: [], isStopped: false, late: [], repeated: { all: [], missed: [] },
    steps: NAMES.filter(name => kindOf(name) === part.kind).map((name) => {
      const all = isDivided(name) ? TESTS : undefined, ran = all && share(all, part, { keyOf: one => one, secondsOf: () => 1 });
      return { name, is: "pass", took: "   1.0 s", command: "x", isRepeat: false, said: all ? `test result: ok. ${ran.length} passed; 0 failed; 1 ignored; 0 measured` : "# pass 3\n# fail 0\n# skipped 0", ...(all && { share: { all, ran, late: [], untried: [] } }) };
    }) };
});
const end = (told, its = plan, soFar = []) => result({ plan: its, told, soFar, commit: SHA, seconds: 725 }), says = (...given) => (({ state, says }) => [state, says])(end(...given));
const stepOf = (told, part) => told.find(one => one.part === part).steps.at(-1);
const FAILED = { is: "FAIL", said: "test a_guard ... FAILED\n\nfailures:\n    a_guard\n\ntest result: FAILED. 4 passed; 1 failed; 0 ignored" };

test("what all Macs say together passes in the words that merge.mjs reads, and names GitHub's Macs", () => {
  assert.deepEqual(says(good()), ["success", "Passed the Mac's part: 28 tests, 1 skipped, in 12 min, on GitHub's Macs"]);
});

test("without any part, or with one that was cut, came twice, ran something else or that nobody asked for, there is no result", () => {
  for (const { part } of good()) assert.deepEqual(says(good().filter(one => one.part !== part)), ["error", `No result: ${part} is missing, on GitHub's Macs`]);
  assert.equal(says([])[0], "error");
  for (const spoil of [one => one.isStopped = true, one => one.commit = OLD, one => one.since = OLD, one => one.everyStep = NAMES.slice(1), one => one.steps.pop(), one => one.steps.at(-1).is = "not run",
    one => delete one.steps.at(-1).is, (one, all) => all.push(one), (one, all) => all.push({ ...one, part: "host" })]) {
    for (let at = 0; at < good().length; at++) {
      const told = good();
      spoil(told[at], told);
      assert.equal(says(told)[0], "error", `${spoil} at ${told[at].part}`);
    }
  }
  assert.equal(says(good(), { ...plan, commit: OLD })[0], "error");
  assert.deepEqual(says([], null), ["error", "No result: no Mac said anything, on GitHub's Macs"]);
  const lost = good();
  stepOf(lost, "rust").share.ran.pop();
  assert.match(says(lost)[1], /^No result: no part ran 1 of 10 tests of "Rust: the Mac's part", such as /);
  // GitHub refuses a status with more letters, and then nobody would read why.
  const long = good();
  for (const { steps } of long) for (const { share } of steps) if (share) [share.all, share.ran] = [share.all, share.ran].map(tests => tests.map(one => `${one}${"_long".repeat(20)}`));
  stepOf(long, "rust").share.ran.pop();
  const [state, why] = says(long);
  assert.deepEqual([state, why.length, why.endsWith("…, on GitHub's Macs")], ["error", 139, true], why);
});

test("a test that GitHub's Mac cannot try is named with the pass, so that somebody can play it elsewhere", () => {
  const told = good(), [one, two] = UNPROTECTED, lineOf = (test, why = WITHOUT) => `${RUST}, ${test.split(" ")[1]}. ${why}`;
  stepOf(told, "rust").share.untried.push(one, two, one);
  told.find(one => one.part === "rust").leftOut.push(...[one, two].map(test => lineOf(test)));
  assert.deepEqual(says(told), ["success", "Passed the Mac's part: 28 tests, 1 skipped, in 12 min, on GitHub's Macs. Not tried there: 2 of them"]);
  const { status, stdout, asked, summary } = runs(["say"], { told });
  assert.equal(status, 0);
  for (const text of [stdout, summary]) assert.match(text, /^Not tried there\..*owner's Mac:\n {2}killed-host what_hides_\w+\n {2}process hidden::what_surely_\w+\nCommit a{40}$/m);
  assert.match(asked.at(-1), /Not tried there: 2 of them"/);
  // Whatever else could not be tried is no pass, and neither is one of these for another reason, or a step that is none of Rust.
  for (const [spoil, name] of [
    [its => stepOf(its, "rust").share.untried.push("claude_commands a_guard"), "claude_commands a_guard"],
    [its => stepOf(its, "rust").share.untried.push("process a_guard"), "process a_guard"], [its => its[1].leftOut.push(lineOf("process a_guard")), `${RUST}, a_guard`],
    [its => its[1].leftOut.push(lineOf(one, "Not tried: there is no network")), `${RUST}, ${one.split(" ")[1]}`], [its => its.at(-1).leftOut.push(`Script: what a Mac does otherwise. ${WITHOUT}`), "Script: what a Mac does otherwise"],
    [its => its.find(one => one.part === "small").steps[0].said += "\nskipped 'NOT TRIED: there is no tmux'", "Repository"],
  ]) {
    const its = structuredClone(told);
    spoil(its);
    const [state, why] = says(its), whole = `No result: not tried there: ${name}`;
    assert.deepEqual([state, why], ["error", `${whole.length <= 118 ? whole : `${whole.slice(0, 118)}…`}, on GitHub's Macs`]);
  }
  Object.assign(stepOf(told, "rust"), FAILED);
  assert.deepEqual(says(told), ["failure", "Failed: a_guard, on GitHub's Macs"]);
});

test("a red one names its test, also beside a part that is missing or was cut", () => {
  for (const spoil of [told => told, told => told.filter(one => one.part !== "pages"), (told) => { told[0].isStopped = true; return told; }]) {
    const told = good();
    Object.assign(stepOf(told, "rust"), FAILED);
    assert.deepEqual(says(spoil(told)), ["failure", "Failed: a_guard, on GitHub's Macs"]);
  }
  // A step that was cut says nothing of the commit, but a test that failed before that does.
  const cut = good(), its = cut.find(one => one.part === "rust");
  its.isStopped = true;
  Object.assign(its.steps[0], { is: "FAIL", said: "it was cut" });
  assert.deepEqual(says(cut), ["error", "No result: rust was stopped, on GitHub's Macs"]);
  Object.assign(its.steps[0], FAILED);
  assert.equal(says(cut)[0], "failure");
  // Beside it something of the network broke, and neither says anything of the commit.
  const both = good(), lost = both.find(one => one.part === "rust");
  lost.isStopped = true;
  Object.assign(lost.steps[0], { is: "FAIL", said: "it was cut" });
  Object.assign(stepOf(both, "lint"), { is: "FAIL", said: "error: failed to download `a`" });
  assert.deepEqual(says(both), ["error", "No result: rust was stopped, on GitHub's Macs"]);
  // A step without tests that failed in a part of its own did fail.
  Object.assign(stepOf(both, "lint"), { is: "FAIL", said: "error: it is wrong" });
  assert.deepEqual(says(both), ["failure", "Failed: Rust: lint, on GitHub's Macs"]);
  // Whatever another commit had says nothing of this one.
  its.commit = OLD;
  assert.equal(says(cut)[0], "error");
});

test("a test that may leave something out there and is gone, or gives another reason, is named", () => {
  const all = `println!("${WITHOUT}");\n${UNPROTECTED.map(one => `#[test]\nfn ${one.split(/ |::/).at(-1)}() {}\n`).join("\n")}`;
  assert.deepEqual(wrongUntried(() => all), []);
  for (const one of UNPROTECTED) assert.deepEqual(wrongUntried(() => all.replace(`${one.split(/ |::/).at(-1)}(`, "renamed(")), [one]);
  assert.deepEqual(wrongUntried(() => all.replace(WITHOUT, "Not tried: something else")), [WITHOUT]);
});

test("what a test failed with counts also if its Mac ended before the part could say how it went", () => {
  const LINE = `So far: ${RUST} failed, first with process a_guard. The rest still runs.`, begun = [{ commit: SHA, part: "rust", line: LINE }], without = good().filter(one => one.part !== "rust");
  const ends = (told, soFar) => (({ state, says }) => [state, says])(end(told, plan, soFar)), RED = ["failure", "Failed: process a_guard, on GitHub's Macs"];
  assert.deepEqual(ends(without, begun), RED);
  assert.deepEqual(ends(without, []), ["error", "No result: rust is missing, on GitHub's Macs"]);
  assert.deepEqual(ends(without, [{ ...begun[0], commit: OLD }]), ["error", "No result: rust is missing, on GitHub's Macs"]);
  // One that was stopped can lack what it had seen. One that came to its end lacks nothing.
  const stopped = good();
  stopped.find(one => one.part === "rust").isStopped = true;
  assert.deepEqual(ends(stopped, begun), RED);
  assert.equal(ends(good(), begun)[0], "success");
  assert.deepEqual(ends(good().filter(one => one.part !== "pages"), begun), ["error", "No result: pages is missing, on GitHub's Macs"]);
  assert.equal(JSON.parse(runs(["say"], { told: without, begun }).asked.at(-1)).state, "failure");
});

test("a failed build counts even alongside a duplicate report, and one without room on the disk is no result", () => {
  for (const duplicate of [false, true]) {
    const told = good().filter(one => one.part !== "rust"), build = { ...told.find(one => one.part === "build") };
    build.steps = [{ ...build.steps[0], is: "FAIL", said: "error: it does not compile" }];
    const its = duplicate ? [...told, build] : told.map(one => one.part === "build" ? build : one);
    assert.deepEqual(says(its), ["failure", "Failed: Rust: build the Mac's part, on GitHub's Macs"]);
    build.steps[0].said = "error: No space left on device (os error 28)";
    assert.equal(says(its)[0], "failure", "some tests play a full disk");
    build.isFull = true;
    assert.deepEqual(says(its), ["error", "No result: the disk was full, on GitHub's Macs"]);
    // It excuses nothing on another Mac, not even a test that plays a full disk.
    Object.assign(stepOf(its, "pages"), { ...FAILED, said: `No space left on device\n${FAILED.said}` });
    assert.deepEqual(says(its), ["failure", "Failed: a_guard, on GitHub's Macs"]);
  }
  // Two builds broke, and only one of them by the network.
  for (const order of [[0, 1], [1, 0]]) {
    const told = good().filter(one => !["build", "rust"].includes(one.part)), build = good().find(one => one.part === "build");
    const both = ["error: failed to download `a`", "error: it does not compile"].map(said => ({ ...build, steps: [{ ...build.steps[0], is: "FAIL", said }] }));
    const { state, bad } = end([...told, ...order.map(at => both[at])]);
    assert.deepEqual([state, bad.map(one => one.said.includes("compile"))], ["failure", [true, false]]);
    assert.deepEqual(says([...told, both[0]]), ["error", "No result: something did not arrive over the network, on GitHub's Macs"]);
  }
});

test("two Macs play every step with a single Rust build", () => {
  assert.deepEqual(SHARES, ["rust", "others"]);
  assert.deepEqual(SHARES.map(one => partsOf(one, plan)), [["build", "rust"], ["small", "lint", "pages"]]);
  assert.deepEqual(partsOf("others", planOf([...NAMES, "Rust: Orchard as a service"])).at(-1), "service", "one that comes later is there too");
});

const flow = readFileSync(new URL("../../.github/workflows/mac.yml", import.meta.url), "utf8").replaceAll(/^ *#.*\n/gm, ""), [head, play, last] = flow.split(/^ {2}(?=play:|result:)/m);
test("only main's own workflow says it, begun by hand, and what runs a commit can write nothing", () => {
  assert.match(head, /^on:\n {2}workflow_dispatch:\n {4}inputs:\n {6}commit:\n/m);
  assert.doesNotMatch(flow, /pull_request|push:|schedule|secrets\.|write-all/);
  assert.match(head, /^permissions:\n {2}contents: read\n(?=\S)/m);
  assert.match(head, /^  workflow_call:\n    inputs:\n      mac_pair:\n        type: string\n      division:\n        type: string\n      round:/m);
  assert.match(head, /^  BASE: \$\{\{ inputs.parent \|\| github.event.merge_group.base_sha \|\| github.sha \}\}$/m);
  assert.match(head, /^  JUDGE: \$\{\{ inputs.judge \|\| github.event.merge_group.base_sha \|\| github.sha \}\}$/m);
  assert.match(head, /^  COMMIT: \$\{\{ github.event.merge_group.head_sha \|\| inputs.commit \}\}$/m);
  assert.match(head, /^cache-mode: none$/m);
  assert.match(head, /^run-name: The Mac's part of \$\{\{ inputs\.commit \}\}$/m);
  for (const [job, when] of [[play, "if: "], [last, "if: always() && "]]) assert(job.includes(`\n    ${when}(github.ref == 'refs/heads/${TRUNK}' && github.event_name == 'workflow_dispatch' || github.event_name == 'merge_group' && github.event.merge_group.base_ref == 'refs/heads/${TRUNK}')\n`));
  // Nobody adds a right where something of the commit runs, and the job that has one never has its files.
  assert.doesNotMatch(play, /permissions:|: write/);
  assert.deepEqual([...flow.matchAll(/^ +(\S+): write$/gm)].map(([, one]) => one), ["statuses"]);
  assert.match(last, /git checkout --quiet --force --detach "\$JUDGE"\n/);
  assert.doesNotMatch(last, /fetch .*\$COMMIT|checkout .*\$COMMIT|continue-on-error/);
  assert.doesNotMatch(play, /continue-on-error/);
  // What stands in the order never becomes a part of a command.
  assert.doesNotMatch(flow, /^ +run:.*\$\{\{/m);
  for (const [, block] of flow.matchAll(/run: \|\n((?: {10}.*\n)+)/g)) assert.doesNotMatch(block, /\$\{\{/);
  for (const [, action] of flow.matchAll(/^ +uses: (.+)$/gm)) assert.match(action, /^actions\/[\w-]+@[0-9a-f]{40} # v/);
  // The commit's own scripts could say anything, so main's play and join.
  assert.match(play, /run: exec mise exec -- node "\$RUNNER_TEMP\/own\/scripts\/github\/mac\.mjs" play "\$SHARE"\n/);
  assert.match(play, /git worktree add --quiet --detach "\$RUNNER_TEMP\/own" "\$JUDGE"\n/);
  const matrix = /share: \$\{\{ fromJSON\((.+)\) \}\}/.exec(play)[1];
  const shares = (event_name, division, mac_pair) => JSON.parse(new Function("github", "inputs", `return ${matrix}`)({ event_name }, { division, mac_pair }));
  assert.deepEqual(shares("workflow_dispatch"), SHARES);
  assert.deepEqual(shares("merge_group", "group", "yes"), SHARES);
  const old = ["rust:1/3", "rust:2/3", "rust:3/3", "others"];
  for (const marker of [undefined, "", "no"]) assert.deepEqual(shares("merge_group", "group", marker), [...old, "lint"]);
  assert.deepEqual(shares("merge_group", ""), old);
  const queue = readFileSync(new URL("../../.github/workflows/queue.yml", import.meta.url), "utf8");
  assert(queue.includes("      mac_pair: ${{ steps.ask.outputs.mac_pair }}\n"));
  for (const job of ["mac", "second"]) {
    const block = queue.split(`\n  ${job}:\n`)[1].split(/\n  \w+:/)[0];
    assert(block.includes("      mac_pair: ${{ needs.review.outputs.mac_pair }}\n"));
  }
});

test("each attempt only reads what it wrote itself, and no job of a change stands behind five Macs for ever", () => {
  assert.match(play, /name: mac-\$\{\{ inputs\.round \}\}-\$\{\{ github\.run_attempt \}\}-\$\{\{ strategy\.job-index \}\}\n/);
  assert.match(last, /pattern: mac-\$\{\{ inputs\.round \}\}-\$\{\{ github\.run_attempt \}\}-\*\n/);
  const [job, step] = [...play.matchAll(/timeout-minutes: (\d+)/g)].map(([, one]) => Number(one));
  assert(step < job && job <= 45, "a part that is cut still tells what it knows");
});

/** What Node loads before mac.mjs, to change something of a module for it. */
const changed = (module, how) => ({ NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(`import it from "node:${module}"; import { syncBuiltinESMExports } from "node:module"; ${how}; syncBuiltinESMExports();`)}` });
/** Runs mac.mjs with a folder of its own, a `gh` that writes down what it is asked and handed, and a check.mjs of the commit that does `check`. Nobody waits between two tries. */
function runs(args, { told = [], previous, its = plan, check = "", gh = "", env = changed("timers/promises", 'it.setTimeout = async s => console.log(`waits ${s / 1000}`)'), half, begun = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), "mac-")), at = name => join(root, name), read = name => existsSync(at(name)) ? readFileSync(at(name), "utf8") : "";
  try {
    for (const name of ["told", "bin", "scripts"]) mkdirSync(at(name));
    if (previous) {
      mkdirSync(at("previous"));
      for (const one of previous) writeFileSync(at(`previous/${one.part.replaceAll(/\W/g, "-")}.json`), JSON.stringify(one));
    }
    if (its) writeFileSync(at("told/plan-others.json"), JSON.stringify(its));
    for (const one of told) writeFileSync(at(`told/${one.part.replaceAll(/\W/g, "-")}.json`), JSON.stringify(one));
    for (const one of begun) writeFileSync(at(`told/so-far-${one.part.replaceAll(/\W/g, "-")}.json`), JSON.stringify(one));
    if (half) writeFileSync(at(`told/${half}`), '{"part": ');
    writeFileSync(at("bin/gh"), `#!/bin/sh\nfor one; do echo "$one"; done >> "${at("asked")}"\n[ "$6" = --input ] && { cat "$7"; echo; } >> "${at("asked")}"\n${gh}\n`, { mode: 0o755 });
    writeFileSync(at("scripts/check.mjs"), `const fs = process.getBuiltinModule("node:fs"), args = process.argv.slice(2), value = flag => args[args.indexOf(flag) + 1];
fs.appendFileSync("played", JSON.stringify({ args, env: Object.keys(process.env) }) + "\\n");
if (args.includes("--plan")) fs.writeFileSync(value("--plan"), ${JSON.stringify(JSON.stringify(plan))});
else fs.writeFileSync(value("--tell"), JSON.stringify({ part: value("--part") }));
${check}\n`);
    const { status, stdout, stderr } = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: root, encoding: "utf8", timeout: 60_000,
      env: { PATH: [at("bin"), process.env.PATH].join(delimiter), HOME: root, COMMIT: SHA, RUNNER_TEMP: root, GITHUB_REPOSITORY: "a/b", GITHUB_SERVER_URL: "https://github.test", GITHUB_RUN_ID: "100", GITHUB_OUTPUT: at("output"), GITHUB_STEP_SUMMARY: at("summary"), GH_TOKEN: "secret", CI: "true", ...env } });
    return { status, stdout, stderr, asked: read("asked").split("\n").slice(0, -1), small: read("told/small.json") && JSON.parse(read("told/small.json")), state: JSON.parse(read("asked").split("\n").findLast(line => line.startsWith("{")) ?? "{}").state, output: read("output"), left: read("verdict.json"), begun: read("told/so-far-small.json") && JSON.parse(read("told/so-far-small.json")), summary: read("summary"), told: readdirSync(at("told")).sort(), plan: !half && read("told/plan-others.json") && JSON.parse(read("told/plan-others.json")),
      played: read("played").split("\n").filter(Boolean).map(line => JSON.parse(line)) };
  } finally {
    rmSync(root, { recursive: true });
  }
}
test("a Mac puts down the first test that failed while the part still runs, but nothing from a full disk", () => {
  const LINE = "So far: Script: what a Mac does otherwise failed, first with it holds. The rest still runs.", says = line => `if (value("--part") === "small") { console.log(${JSON.stringify(line)}); const until = Date.now() + 10_000; while (!fs.existsSync(value("--tell").replace(/small/, "so-far-small")) && Date.now() < until) await new Promise(done => setTimeout(done, 20)); console.log("saw it", Date.now() < until); process.exitCode = 1; }`;
  const one = runs(["play", "others"], { its: null, check: says(LINE) });
  assert.deepEqual(one.begun, { commit: SHA, part: "small", line: LINE });
  assert.match(one.stdout, /The rest still runs\.\nsaw it true\n/, "and all that the part says still stands in the log");
  const quick = line => `if (value("--part") === "small") { console.log(${JSON.stringify(line)}); process.exitCode = 1; }`;
  assert.equal(runs(["play", "others"], { its: null, check: quick(LINE), env: changed("fs", "it.statfsSync = () => ({ bavail: 0, bsize: 1 })") }).begun, "");
  // check.mjs does not name a test of a script there, but its step said which one it was. What its later steps say changes nothing.
  const ended = (name, said) => `\n== ${name}: x\n${said}\nFAIL    1.0 s  ${name}\nSo far: ${name} failed. The rest still runs.`;
  const both = `${ended("Script: a", "not ok 1 - it holds\n  ---\n  type: 'test'\n  ...\n# fail 1")}\n${ended("Script: b", "not ok 1 - another\n  ---\n  type: 'test'\n  ...\n# fail 1")}`;
  assert.equal(runs(["play", "others"], { its: null, check: quick(both) }).begun.line, "So far: Script: a failed, first with it holds. The rest still runs.");
  // A step without a test can have broken by whatever ended the Mac.
  assert.equal(runs(["play", "others"], { its: null, check: quick(ended("Format", "x.rs is wrong")) }).begun, "");
  assert.equal(runs(["play", "others"], { its: null, check: quick("So far: Format failed. The rest still runs.") }).begun, "");
});

test("the last job writes one status to exactly this commit, with its own address, and ends well only after a pass", () => {
  const { status, asked, output } = runs(["say"], { told: good() });
  assert.deepEqual([status, output], [0, "said=yes\n"]);
  assert.deepEqual([asked.slice(0, 6), asked.length, JSON.parse(asked[7])], [["api", `repos/a/b/statuses/${SHA}`, "--silent", "--method", "POST", "--input"], 8,
    { context: "Mac", state: "success", description: "Passed the Mac's part: 28 tests, 1 skipped, in 12 min, on GitHub's Macs", target_url: "https://github.test/a/b/actions/runs/100" }]);
  const red = good();
  Object.assign(stepOf(red, "rust"), FAILED);
  const base = "b".repeat(40), branch = "c".repeat(40), env = { GITHUB_EVENT_NAME: "merge_group", BASE: base, JUDGE: base };
  const group = runs(["say"], { told: red, env, gh: `case "$2" in */git/commits/*) echo '{"parents":[{"sha":"${base}"},{"sha":"${branch}"}]}' ;; esac` });
  assert.deepEqual(group.asked.filter(one => one.includes("/statuses/")), [`repos/a/b/statuses/${SHA}`, `repos/a/b/statuses/${branch}`]);
  assert.deepEqual([group.status, group.output], [1, `said=yes\nstate=failure\ncommit=${SHA}\n`]);
  for (const main of [base, "d".repeat(40)]) {
    const redGroup = runs(["say"], { told: red, env: { ...env, JUDGE: "d".repeat(40) }, gh: `case "$2" in
      */git/commits/*) echo '{"parents":[{"sha":"${base}"},{"sha":"${branch}"}]}' ;;
      */git/ref/heads/${TRUNK}) echo '{"object":{"sha":"${main}"}}' ;; esac` });
    assert.deepEqual(redGroup.asked.filter(one => one.includes("/statuses/")), (main === base ? [SHA, branch] : [SHA]).map(sha => "repos/a/b/statuses/" + sha));
    assert.equal(redGroup.state, "failure");
  }
  const retry = runs(["say"], { told: good(), previous: red, env, gh: `case "$2" in */git/commits/*) echo '{"parents":[{"sha":"${base}"},{"sha":"${branch}"}]}' ;; esac` });
  assert.equal(retry.state, "failure");
  assert.match(retry.stdout, /First attempt: Failed: a_guard[^]*Second attempt: Passed/);
  const yes = runs(["say"], { told: good(), env });
  assert.deepEqual([yes.asked.length, yes.output], [8, `said=yes\nstate=success\ncommit=${SHA}\n`]);
  // merge.mjs believes no run that did not end well.
  for (const [told, state] of [[red, "failure"], [good().slice(1), "error"], [[], "error"]]) {
    const ended = runs(["say"], { told });
    assert.deepEqual([ended.status, ended.output, ended.state], [1, "said=yes\n", state]);
  }
  assert.equal(runs(["say"], { told: [], its: null }).state, "error");
  // A disk that was full can leave half a file, and that hides nothing that another Mac found.
  for (const [half, state] of [["lint.json", "failure"], ["plan-others.json", "error"]]) assert.equal(runs(["say"], { told: red, half }).state, state);
  assert.match(runs(["say"], { told: good(), half: "lint.json" }).asked[7], /No result: lint is missing/);
  // What failed stands at the end of the log, however much the others said.
  stepOf(red, "pages").said += "x".repeat(300_000);
  stepOf(red, "rust").said = stepOf(red, "rust").said.replace("\n\nfailures", "\nleft is not right\n\nfailures");
  assert.match(runs(["say"], { told: red }).stdout.slice(-3_000), /\nWhat ran: the Mac's part, [^]*\nFAIL .* {2}Rust: the Mac's part\n[^]*left is not right/);
  // If GitHub does not take it, it hears the same again, and after that from the next step of the workflow. So a red one does not become one that may run again.
  const lost = runs(["say"], { told: red, gh: "exit 1" }), late = runs(["say"], { told: red, gh: '[ -e tried ] || { touch tried; exit 1; }' });
  assert.deepEqual([lost.status, lost.output, lost.asked.length / 8, JSON.parse(lost.left), lost.stdout.match(/^waits \d+$/gm)], [1, "", 4, JSON.parse(lost.asked[7]), ["waits 5", "waits 20", "waits 60", "waits 0"]]);
  assert.deepEqual([lost.state, late.state, late.output, late.asked.length / 8], ["failure", "failure", "said=yes\n", 2]);
  const block = /name: Say it if the step before could not\n[^]*?run: \|\n([^]*)$/.exec(last)[1], step = (left) => {
    const root = mkdtempSync(join(tmpdir(), "mac-"));
    try {
      if (left !== undefined) writeFileSync(join(root, "verdict.json"), left);
      writeFileSync(join(root, "gh"), `#!/bin/sh\necho "$*"\n[ "$6" != --input ] || cat "$7"\n`, { mode: 0o755 });
      return spawnSync("bash", ["-e", "-o", "pipefail", "-c", block], { encoding: "utf8", env: { PATH: [root, process.env.PATH].join(delimiter), COMMIT: SHA, RUNNER_TEMP: root, GITHUB_REPOSITORY: "a/b", GITHUB_SERVER_URL: "https://github.test", GITHUB_RUN_ID: "100" } }).stdout;
    } finally {
      rmSync(root, { recursive: true });
    }
  };
  assert.match(step(lost.left), new RegExp(`^api repos/a/b/statuses/${SHA} --silent --method POST --input \\S+\n\\{"context":"Mac","state":"failure",[^\n]+\\}$`));
  for (const nothing of [undefined, ""]) assert.match(step(nothing), new RegExp(`^api repos/a/b/statuses/${SHA} .*context=Mac -f state=error -f description=No result: [^\n]+\n$`));
  assert.match(last, /if: \(failure\(\) \|\| cancelled\(\)\) && steps\.join\.outputs\.said != 'yes'\n/);
  for (const COMMIT of ["", "main", `${SHA}/x`]) assert.deepEqual([runs(["say"], { told: good(), env: { COMMIT } })].map(one => [one.status, one.asked]), [[1, []]]);
});

test("a Mac plays its share of the commit without the job's token, and tells the plan and one build that is good", () => {
  const partsPlayed = one => one.played.slice(1).map(({ args }) => args[args.indexOf("--part") + 1]);
  const [first, others] = SHARES.map(one => runs(["play", one], { its: null, env: { SHARE: one } }));
  assert.deepEqual([first, others].map(one => [one.status, partsPlayed(one), one.told]), [
    [0, ["build", "rust"], ["build.json", "plan-rust.json", "rust.json"]],
    [0, ["small", "lint", "pages"], ["lint.json", "pages.json", "plan-others.json", "small.json"]]]);
  assert(others.plan.began > plan.began);
  for (const { args, env } of [...first.played, ...others.played]) {
    assert(args.includes("--mac"));
    assert.deepEqual(env.filter(name => /^(GITHUB_|GH_|RUNNER_|CI$|COMMIT$|SHARE$)/.test(name)), []);
  }
  // What did not build is not tested, and a red share hides no other.
  const unbuilt = runs(["play", SHARES[0]], { its: null, check: 'if (value("--part") === "build") process.exitCode = 1;' }), red = runs(["play", "others"], { its: null, check: 'if (value("--part") === "small") process.exitCode = 1;' });
  assert.deepEqual(unbuilt.told, ["build.json", "plan-rust.json"]);
  // Where it ends the disk can be full, and only that Mac knows it.
  const full = changed("fs", "it.statfsSync = () => ({ bavail: 0, bsize: 1 })");
  const fails = 'if (value("--part") === "small") process.exitCode = 1;', isFull = env => runs(["play", "others"], { its: null, check: fails, env }).small.isFull;
  assert.deepEqual([isFull(full), isFull({})], [true, undefined]);
  assert.deepEqual([unbuilt, red].map(one => [one.status, partsPlayed(one)]), [[1, ["build"]], [1, ["small", "lint", "pages"]]]);
  assert.deepEqual([runs(["play", "rust:1/4"])].map(one => [one.status, one.played]), [[1, []]]);
});
