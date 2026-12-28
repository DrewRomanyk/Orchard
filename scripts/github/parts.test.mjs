// node --test scripts/github/parts.test.mjs
// Whether a check that was divided over several computers says what really ran.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PARTS, isDivided, kindOf, readPart, share } from "../divide.mjs";
import { TRUNK } from "../trunk.mjs";
import { coveredBy, hasRepeated } from "../what-ran.mjs";
import { gaps, partsOf, result } from "./parts.mjs";

const SHA = "a".repeat(40), OLD = "b".repeat(40);
const NAMES = ["Web: build the page", "Repository", "Format", "Rust: build the tests", "Rust: the nearest tests and the guards", "Browser: test:browser, the guards", "Browser: test:host",
  "Rust: new and changed tests, 5 times", "Rust: build the Host for the page"];
const RUST = NAMES[4], AGAIN = NAMES[7], PAGES = NAMES[5];
const plan = { commit: SHA, steps: NAMES.map(name => ({ name, kind: kindOf(name), seconds: name === RUST ? 2500 : 0 })) };
const TESTS = Array.from({ length: 10 }, (_, at) => `journeys/a.rs test_${at}`);
const said = { rust: many => `test result: ok. ${many} passed; 0 failed; 1 ignored; 0 measured`, other: "ℹ pass 3\nℹ fail 0\nℹ skipped 0" };

/** What each part says if all is well. */
function good(its = plan) {
  const { build, behind, alone } = partsOf(its);
  return [...build, ...behind, ...alone].map((text) => {
    const part = readPart(text), names = NAMES.filter(name => kindOf(name) === part.kind && (part.at === 1 || isDivided(name)));
    return { commit: SHA, part: text, what: "the quick check", everyStep: NAMES, guarded: ["rights"], leftOut: ["Contracts"], isStopped: false, late: [], repeated: { all: ["a", "b"], missed: [] },
      steps: names.map((name) => {
        const all = isDivided(name) ? TESTS : undefined, ran = all && share(all, part, { keyOf: one => one, secondsOf: () => 1 });
        return { name, is: "pass", took: "   1.0 s", command: "x", said: all ? said.rust(ran.length) : said.other, isRepeat: name === AGAIN, ...(all && { share: { all, ran, late: [] } }) };
      }) };
  });
}
const end = told => result({ plan, told, commit: SHA, seconds: 125, what: "the quick check" });
const stepOf = (told, part, name) => told.find(one => one.part === part).steps.find(one => one.name === name);

test("all parts together say the same as one check, in the words that merge.mjs reads", () => {
  const { state, title, text } = end(good());
  assert.equal(state, "success", title);
  assert.match(title, /^Passed the quick check, all of rights: \d+ tests, \d+ skipped, in 2 min\. Without the Mac's part$/);
  assert.deepEqual([hasRepeated({ state, description: title }), coveredBy({ state, description: title })], [true, ["rights"]]);
  assert.match(text, /the guards, 2 of 3/);
});

test("without any one of its parts a check has no result", () => {
  for (const { part } of good()) {
    const { state, title } = end(good().filter(one => one.part !== part));
    assert.deepEqual([state, title], ["error", `No result: ${part} is missing`]);
  }
  assert.equal(end([]).state, "error");
});

test("a part that was cut, ran another commit, came twice or that nobody asked for is no pass", () => {
  for (const spoil of [one => one.isStopped = true, one => one.commit = OLD, one => one.everyStep = NAMES.slice(1), (one, all) => all.push(one), (one, all) => all.push({ ...one, part: "rust:4/4" })]) {
    for (let at = 0; at < good().length; at++) {
      const told = good();
      spoil(told[at], told);
      assert.equal(end(told).state, "error", `${spoil} at ${told[at].part}`);
    }
  }
  assert.equal(result({ plan: { ...plan, commit: OLD }, told: good(), commit: SHA, seconds: 1, what: "the quick check" }).state, "error");
});

test("a step without a result is no pass, whatever a part calls it", () => {
  for (const is of [undefined, "not run", "none", "no time", "skipped", "running"]) {
    for (const name of NAMES) {
      const told = good();
      stepOf(told, told.find(one => one.steps.some(step => step.name === name)).part, name).is = is;
      assert.notEqual(end(told).state, "success", `${is} at ${name}`);
    }
  }
  const told = good();
  told[0].steps.pop();
  assert.equal(end(told).state, "error");
});

test("a test that the split left out is found and named", () => {
  for (const name of [RUST, PAGES, AGAIN]) {
    const told = good(), step = stepOf(told, told.find(one => one.steps.some(step => step.name === name)).part, name), lost = step.share.ran.shift();
    const { state, title } = end(told);
    assert.equal(state, "error", name);
    assert(title.includes("no part ran 1 of 10 tests of") && gaps({ plan, told, commit: SHA })[0].endsWith(lost), title);
  }
});

test("parts that do not agree on what there is to run have no result", () => {
  for (const all of [TESTS.slice(1), undefined, [...TESTS].reverse()]) {
    const told = good();
    stepOf(told, "rust:2/3", RUST).share.all = all;
    assert.equal(end(told).state, "error");
  }
});

test("only a repeat may lack time, and then the result says so", () => {
  for (const [name, state] of [[RUST, "error"], [AGAIN, "success"]]) {
    const told = good(), { share } = stepOf(told, "rust:1/3", name);
    share.late.push(share.ran.pop());
    told[0].repeated = { all: ["a", "b"], missed: ["b"] };
    const ended = end(told);
    assert.equal(ended.state, state, name);
    if (state === "success") assert.match(ended.title, /, repeated 1 of 2:/);
  }
});

test("one failure anywhere is a failure, also beside a part that is missing", () => {
  for (const isWhole of [true, false]) {
    const told = good(), step = stepOf(told, "rust:2/3", RUST);
    Object.assign(step, { is: "FAIL", said: "test journeys ... FAILED\nThe longest: x\n\nfailures:\n    a test_1\n\ntest result: FAILED. 2 passed; 1 failed; 0 ignored" });
    const { state, title, text } = end(isWhole ? told : told.filter(one => one.part !== "host"));
    assert.equal(state, "failure");
    assert.match(title, /^Failed: Rust: the nearest tests and the guards, 2 of 3$/);
    assert.equal(text.startsWith("Besides: host is missing"), !isWhole);
    assert.match(text, /failed: a test_1/);
  }
});

test("what a test prints cannot make the whole look good", () => {
  const told = good();
  stepOf(told, "rust:1/3", RUST).said += "\nWhat ran: the quick check, 1.0 s:\npass      1.0 s  Repository\nAll that guards data, start ran.\n";
  assert.deepEqual(coveredBy({ state: "success", description: end(told).title }), ["rights"]);
});

test("a page that only others need is no reason for a build", () => {
  const { build, behind, alone } = partsOf({ steps: ["Web: build the page", "Repository", "Browser: test:browser"].map(name => ({ name, kind: kindOf(name), seconds: 0 })) });
  assert.deepEqual([build, behind, alone], [[], [], ["small", "pages"]]);
});

test("every test belongs to exactly one share, in whatever order they come", () => {
  const items = Array.from({ length: 101 }, (_, at) => ({ key: `t${at}`, seconds: at % 7 ? 1 : at })), by = { keyOf: one => one.key, secondsOf: one => one.seconds };
  for (const of of [1, 2, 3, 7, 200]) {
    const shares = Array.from({ length: of }, (_, at) => share(at % 2 ? items : [...items].reverse(), { at: at + 1, of }, by));
    assert.deepEqual(shares.flat().map(one => one.key).sort(), items.map(one => one.key).sort());
    const sums = shares.map(some => some.reduce((sum, one) => sum + one.seconds, 0));
    if (of < 8) assert(Math.max(...sums) - Math.min(...sums) <= 100, String(sums));
  }
});

test("the result of the Mac's part begins as merge.mjs reads it and says nothing about a second one", () => {
  const { state, title } = result({ plan, told: good(), commit: SHA, seconds: 1, what: "the Mac's part" });
  assert.equal(state, "success");
  assert.match(title, /^Passed the Mac's part: /);
  assert.doesNotMatch(title, /Without the Mac's part|matters here/);
});

test("a test that this computer could not try takes away the word of its area, and of no other", () => {
  const withLine = (line, guarded = ["data", "rights", "start"]) => {
    const told = good().map(one => ({ ...one, guarded }));
    told[1].leftOut.push(line);
    return result({ plan, told, commit: SHA, seconds: 1, what: "the quick check" });
  };
  const room = withLine(`${RUST}, sandbox a_run_stays_inside. Not tried: this computer has no such service`);
  assert.deepEqual([room.state, coveredBy({ state: room.state, description: room.title })], ["success", ["data", "rights"]]);
  assert.match(room.title, /Not all that guards start can run here$/);
  assert.match(room.text, /sandbox a_run_stays_inside\. Not tried: this computer has no such service/);
  // Nobody can say what these would have guarded.
  for (const line of [`${RUST}, orchard_runner room::tests::it_holds. Not tried: no systemd`, `${RUST}. Not tried: sandbox has no test that runs on this computer by itself.`]) {
    assert.deepEqual(coveredBy({ state: "success", description: withLine(line).title }), [], line);
  }
  // It guards nothing by that table.
  assert.deepEqual(coveredBy({ state: "success", description: withLine(`${RUST}, long_answers a_long_brief. Not tried: x`).title }), ["data", "rights", "start"]);
  // The own computers cannot try Safari's engine either, and still say this.
  const safari = withLine("Browser: test:panel. Not tried: Safari's engine");
  assert.deepEqual(coveredBy({ state: safari.state, description: safari.title }), ["data", "rights", "start"]);
  // It has to fit into a status, which takes 140 letters.
  assert(room.title.length <= 139, String(room.title.length));
  assert.doesNotMatch(withLine(`${RUST}, sandbox a. Not tried: x`, []).title, /Not all/);
});

test("the Rust tests of the Mac's part are divided over no more Macs than there are", () => {
  const steps = [["Rust: build the Mac's part", 0], ["Rust: the Mac's part", 9000], ["Script: merge", 0]].map(([name, seconds]) => ({ name, kind: kindOf(name), seconds }));
  assert.deepEqual(partsOf({ steps }), { build: ["build"], behind: ["rust:1/4", "rust:2/4", "rust:3/4", "rust:4/4"], alone: ["small"] });
});

test("a step that nobody placed stops the check, and so does an unknown part", () => {
  assert.throws(() => kindOf("Something new"), /Name it in scripts\/divide\.mjs/);
  for (const text of ["", "rust:0/3", "rust:4/3", "rust:1", "all", "Rust"]) assert.throws(() => readPart(text), /There is no part/);
  assert.equal(PARTS.length, 6);
});

const flow = readFileSync(new URL("../../.github/workflows/github.yml", import.meta.url), "utf8").replaceAll(/^ *#.*$/gm, "");
/** Each job with its text, and each step in it. An alias stands for the step that has its anchor. */
const jobs = Object.fromEntries(flow.slice(flow.indexOf("\njobs:\n") + 7).split(/^(?= {2}\w+:$)/m).filter(one => one.trim()).map(one => [/^ {2}(\w+):/.exec(one)[1], one]));
const anchored = Object.fromEntries([...flow.matchAll(/^ {6}- &(\w+)\n((?: {8}.*\n|\n)+)/gm)].map(([, name, text]) => [name, text]));
const listed = Object.fromEntries(Object.values(jobs).flatMap(one => /^ {4}steps: &(\w+)\n([^]*)/m.exec(one) ? [/^ {4}steps: &(\w+)\n([^]*)/m.exec(one).slice(1)] : []));
const stepsOf = job => (listed[/^ {4}steps: \*(\w+)$/m.exec(jobs[job])?.[1]] ?? jobs[job].slice(jobs[job].search(/^ {4}steps:/m))).split(/^ {6}- /m).slice(1).map(one => anchored[/^\*(\w+)/.exec(one)?.[1]] ?? one);
const ifOf = job => /^ {4}if: (.+)$/m.exec(jobs[job])?.[1];

test("one place switches all of it off while the repository is private", () => {
  assert.equal(flow.match(/repository\.private/g).length, 1);
  assert.equal(ifOf("plan"), "${{ !github.event.repository.private }}");
  for (const name of Object.keys(jobs).filter(one => one !== "plan")) {
    assert.match(jobs[name], /^ {4}needs: (plan|\[plan, .+\])$/m, name);
    // GitHub skips a job behind one that was skipped, unless its condition asks for more. `outputs` of a skipped job are empty.
    if (/always|cancelled|failure|success/.test(ifOf(name))) assert.match(ifOf(name), /^always\(\) && needs\.plan\.outputs\.(kind == 'check'|mac == 'true')( && [^|]+)?$/, name);
  }
});

test("each result waits for every job of its check, and no job works for the other one", () => {
  const needsOf = job => /^ {4}needs: \[?([^\]\n]+)/m.exec(jobs[job])?.[1].split(", ") ?? [];
  const parts = Object.keys(jobs).filter(name => stepsOf(name).some(step => /parts\.mjs (plan|run)/.test(step))), isMacs = name => name.startsWith("mac_");
  assert.deepEqual(needsOf("result").sort(), parts.filter(name => !isMacs(name)).sort());
  assert.deepEqual(needsOf("mac_result").sort(), ["plan", ...parts.filter(isMacs)].sort());
  for (const name of [...parts, "result", "mac_result"]) {
    assert.equal(/^ {4}env:\n(?: {6}.*\n)*? {6}ON: mac$/m.test(jobs[name]), isMacs(name), name);
    // Bubblewrap and its like differ, so a Mac's tests on Linux would say nothing about a Mac.
    if (parts.includes(name)) assert.match(jobs[name], isMacs(name) ? /runs-on: macos-15/ : /runs-on: ubuntu-24\.04/, name);
    for (const step of stepsOf(name)) for (const [, its] of step.matchAll(/^ {10}(?:name|pattern): (.+)$/gm)) assert.match(its, /-\$\{\{ env\.ON \}\}/, name);
  }
});

test("exactly one of the two workflows checks a pull request, and a push only reaches the owner's computers", () => {
  const own = readFileSync(new URL("../../.github/workflows/check.yml", import.meta.url), "utf8");
  const holds = (text, github) => new Function("github", "needs", "always", `return ${text.replace(/^\$\{\{ (.+) \}\}$/, "$1")}`)(github, { plan: { outputs: planned(github) } }, () => true);
  const kindOfEvent = /^ {2}KIND: \$\{\{ (.+) \}\}$/m.exec(flow)[1].replaceAll("github.event.pull_request.labels.*.name", "[]").replaceAll(/(?<=[a-z_])\.(?=[a-z])/g, "?.").replace("contains(", "((all, one) => all.includes(one))(");
  /** What `plan` says to the others. Nothing, if GitHub skips it. */
  const planned = github => holdsPlan(github) ? { kind: new Function("github", `return ${kindOfEvent}`)(github) } : {};
  const holdsPlan = github => new Function("github", `return ${ifOf("plan").replace(/^\$\{\{ (.+) \}\}$/, "$1")}`)(github);
  for (const isPrivate of [true, false]) {
    for (const event_name of ["push", "pull_request"]) {
      const github = { event_name, event: { repository: { private: isPrivate }, ...(event_name === "pull_request" && { action: "opened", pull_request: { draft: false } }) } };
      const here = holds(ifOf("result"), github), there = Boolean(holds(/^ {4}if: (.+)$/m.exec(own)[1], github));
      assert.deepEqual([here, there], event_name === "push" || isPrivate ? [false, true] : [true, false], `${event_name}, private: ${isPrivate}`);
    }
  }
  // Groups count for the whole repository, and check.yml takes its own before GitHub skips its job.
  assert.match(flow, /^ {2}group: github-\$\{\{ /m);
  assert.doesNotMatch(own, /^ {2}group: github-/m);
});

test("a job in which tests run can write nothing and has no token beside them", () => {
  assert.match(flow, /^permissions:\n {2}contents: read\n(?=\S)/m);
  const writes = Object.keys(jobs).filter(name => /: write/.test(jobs[name]) || /permissions: \*/.test(jobs[name]));
  assert.deepEqual(writes, ["plan", "result", "mac_result"]);
  assert.deepEqual([...new Set(flow.match(/\w+: write/g))], ["statuses: write"]);
  for (const name of Object.keys(jobs)) {
    for (const step of stepsOf(name)) {
      const run = /^ {8}run: (.*)$/m.exec(step)?.[1] ?? "", hasToken = /github\.token/.test(step);
      if (/parts\.mjs (run|build|pack|unpack|plan)|pnpm/.test(run)) assert(!hasToken, `${name}: ${run}`);
    }
  }
});

test("a stranger reaches none of the owner's computers, no secret and no command", () => {
  for (const [, on] of flow.matchAll(/runs-on: (.+)/g)) assert(["ubuntu-24.04", "macos-15"].includes(on), on);
  assert.equal(flow.match(/runs-on:/g).length, Object.keys(jobs).length);
  assert.equal(flow.match(/timeout-minutes:/g).length, Object.keys(jobs).length);
  assert.doesNotMatch(flow, /pull_request_target|workflow_run|issue_comment|workflow_dispatch|secrets|self-hosted|orchard-/);
  assert.deepEqual([...flow.slice(0, flow.indexOf("\njobs:")).matchAll(/^ {2}(\w+):$/gm)].map(([, name]) => name).filter(name => name !== "run"), ["pull_request", "push"]);
  for (const [, on] of flow.matchAll(/^ {4}branches: \[(.+)\]$/gm)) assert.equal(on, TRUNK);
  // Every `run`, in one line or in a block.
  const commands = [...flow.matchAll(/^( *)(?:- )?run: (?:\|\n((?:\1 {2,}.*\n|\n)+)|(.+)\n)/gm)].map(([, , block, line]) => block ?? line);
  assert.equal(commands.length, flow.match(/^ {8}run: /gm).length);
  for (const one of commands) assert.doesNotMatch(one, /\$\{\{/);
  // What somebody else chose, such as the name of a branch, is in no variable either.
  assert.doesNotMatch(flow, /head\.ref|head_ref|\.title|\.body|label\.name(?! != 'check')/);
});

test("the only actions are GitHub's own, each by its full commit, and only the trunk writes what others read", () => {
  const used = [...flow.matchAll(/^ +(?:- )?uses: (?!\*)(?:&\w+ )?(\S+)/gm)].map(([, name]) => name);
  assert.equal(used.length, flow.match(/\buses: (?!\*)/g).length);
  for (const one of used) assert.match(one, /^actions\/(upload-artifact|download-artifact|cache\/(restore|save))@[0-9a-f]{40}$/);
  const savers = Object.keys(jobs).filter(name => stepsOf(name).some(step => step.includes("actions/cache/save")));
  assert.deepEqual(savers, ["cache", "mac_cache"]);
  for (const name of savers) assert.equal(ifOf(name), "needs.plan.outputs.kind == 'push'", name);
});

/** Runs one command of parts.mjs as a job does, with a played `gh`, and says what that was asked. */
function asJob(command, { event, on = "linux", told = [], its = plan }) {
  const folder = mkdtempSync(path(tmpdir(), "parts-")), at = name => path(folder, name), read = name => existsSync(at(name)) ? readFileSync(at(name), "utf8") : "";
  try {
    mkdirSync(at("told"));
    writeFileSync(at("gh"), `#!/bin/sh\nprintf '%s\\n' "$@" >> "${at("asked")}"\n`, { mode: 0o755 });
    writeFileSync(at("event.json"), JSON.stringify(event));
    if (command === "join") writeFileSync(at("told/plan.json"), JSON.stringify({ ...its, began: Date.now() }));
    told.forEach((one, number) => writeFileSync(at(`told/${number}.json`), JSON.stringify(one)));
    const { status, stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL("parts.mjs", import.meta.url)), command], { encoding: "utf8", env: { PATH: `${folder}:/usr/bin:/bin`, HOME: folder, SHA, ON: on,
      RUNNER_TEMP: folder, GITHUB_REPOSITORY: "a/b", GITHUB_EVENT_PATH: at("event.json"), GITHUB_OUTPUT: at("output"), GITHUB_STEP_SUMMARY: at("summary"), GITHUB_SERVER_URL: "https://github.com", GITHUB_RUN_ID: "1" } });
    return { status, said: stdout + stderr, asked: read("asked").split("\n"), output: read("output"), summary: read("summary") };
  } finally {
    rmSync(folder, { recursive: true });
  }
}
const pullOf = repo => ({ pull_request: { head: { ref: "one", repo }, base: { ref: TRUNK }, body: "" } }), OWN = { full_name: "a/b" };

test("the last job writes one status to the commit it checked, and it is what the parts say", () => {
  const passed = asJob("join", { event: pullOf(OWN), told: good() });
  assert.equal(passed.status, 0, passed.said);
  for (const one of [`repos/a/b/statuses/${SHA}`, "context=Linux", "state=success"]) assert(passed.asked.includes(one), one);
  const cut = asJob("join", { event: pullOf(OWN), told: good().slice(1) });
  assert.deepEqual([cut.status, cut.asked.filter(one => /^(state|context)=/.test(one))], [1, ["context=Linux", "state=error"]]);
  const red = good();
  red[1].steps[0].is = "FAIL";
  const failed = asJob("join", { event: pullOf(OWN), told: red });
  assert.deepEqual([failed.status, failed.asked.includes("state=failure")], [1, true]);
  // The Mac's part of a pull request, and of a push, which has none.
  for (const event of [pullOf(OWN), { ref: `refs/heads/${TRUNK}` }]) {
    const mac = asJob("join", { event, on: "mac", told: good() });
    assert.deepEqual([mac.status, mac.asked.filter(one => /^(state|context)=/.test(one))], [0, ["context=Mac", "state=success"]], mac.said);
  }
});

test("a fork gets no status and no green mark, and is told why", () => {
  for (const repo of [{ full_name: "somebody/b" }, null]) {
    const { status, asked, said, summary } = asJob("join", { event: pullOf(repo), told: good() });
    assert.deepEqual([status, asked], [1, [""]]);
    assert.match(said, /This comes from a fork/);
    assert.match(summary, /Passed the quick check/);
  }
});

test("a push asks here only for the Mac's part", () => {
  const { status, output } = asJob("plan", { event: { ref: `refs/heads/${TRUNK}` } });
  assert.deepEqual([status, output], [0, "mac=true\n"]);
});

test("ready.sh changes no computer that stays", () => {
  const { RUNNER_ENVIRONMENT: _, ...env } = process.env;
  for (const is of [{}, { RUNNER_ENVIRONMENT: "self-hosted" }]) {
    const { status, stdout } = spawnSync("bash", [fileURLToPath(new URL("ready.sh", import.meta.url)), "room"], { env: { ...env, ...is, PATH: "/usr/bin:/bin" }, encoding: "utf8" });
    assert.deepEqual([status, /^Only a computer that GitHub throws away/.test(stdout)], [1, true]);
  }
});
