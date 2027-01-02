// Guards rights: a proposed selection cannot pass a group and a single run cannot excuse missing tests
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { keyOfPage } from "../budget.mjs";
import { GROUP } from "../places.mjs";
import { gaps } from "./parts.mjs";
import { digest, evidence, verified, credits, forGroup, remainingPages } from "./repetitions.mjs";
import { affected, compare, summarize } from "./shadow.mjs";

const judge = "a".repeat(40), commit = "b".repeat(40), head = "c".repeat(40), tree = "d".repeat(40);
const key = "journeys/a.rs a", hash = digest(key);
const result = { is: "tried", code: 0, failed: 0, skipped: 0, passed: 20, notTriedCount: 0, notTried: [], unmet: [], tests: [], more: 0, isNothing: false };
const report = { isWhole: true, share: { all: [key], ran: Array(20).fill(key), late: [], untried: [] } };
const proof = { commit: head, times: 20, keys: [hash] };
const run = { id: 3, head_sha: judge, head_branch: "main", status: "completed", conclusion: "success", path: ".github/workflows/try.yml",
  event: "workflow_dispatch", run_attempt: 1, display_title: `Try ${head} in place 1`, repository: { full_name: "a/b" } };
const job = { id: 4, run_id: 3, head_sha: judge, status: "completed", conclusion: "success", name: "Try, which is no check",
  steps: ["Fetch", "Tools", "Try"].map(name => ({ name, conclusion: "success" })) };
const line = (change = {}) => "2026-12-31T10:00:00Z TRIED " + JSON.stringify({ ...result, proof, ...change }) + "\n";
const read = (changes = {}) => verified({ judge, head, commit, repository: "a/b", git: () => tree,
  runs: [run], jobs: () => [job], log: () => line(), ...changes });

test("twenty successful executions of each Rust case, never an aggregate or an ignored case", () => {
  const make = (share, changes = {}) => evidence(head, { kind: "rust", times: 20, ...changes }, result, { ...report, share });
  assert.deepEqual(make(report.share), proof);
  for (const change of [{ untried: [key] }, { late: [key] }, { all: [key, key] }, { ran: Array(19).fill(key) },
    { ran: [...Array(19).fill(key), "other"] }]) assert.equal(make({ ...report.share, ...change }), undefined);
  assert.equal(make(report.share, { times: 19 }), undefined);
});

test("Playwright proof distinguishes screens, retries, skips and expected failures", () => {
  const file = "web/tests/browser/a.spec.ts", rootDir = process.cwd();
  const make = (change = {}) => evidence(head, { kind: "page", times: 20 }, { ...result, passed: 40 }, { config: { rootDir },
    suites: [{ specs: [{ file, title: "a", tests: Array.from({ length: 40 }, (_, i) => ({ projectName: i < 20 ? "phone" : "desktop",
      status: "expected", expectedStatus: "passed", results: [{ status: "passed", duration: 10, retry: 0 }], ...i === 0 && change })) }] }] });
  assert.deepEqual(make().keys, ["phone", "desktop"].map(project => digest(keyOfPage({ file, titles: ["a"], project }))));
  for (const change of [{ projectName: "desktop" }, { results: [{ status: "passed", retry: 1 }] }, { expectedStatus: "failed" }, { status: "skipped" }, { results: [{ status: "failed" }, { status: "passed" }] }])
    assert.equal(make(change), undefined);
});

test("only one unambiguous successful report from the exact trusted dispatch can count", () => {
  assert.deepEqual(credits(read(), commit, tree), [hash]);
  for (const change of [{ event: "push" }, { path: "x" }, { head_branch: "else" }, { head_sha: head }, { status: "queued" },
    { conclusion: "cancelled" }, { run_attempt: 2 }, { repository: { full_name: "c/d" } }, { display_title: `Try ${commit} in place 1` }])
    assert.equal(read({ runs: [{ ...run, ...change }] }), undefined);
  for (const change of [{ run_id: 9 }, { head_sha: head }, { conclusion: "skipped" }, { steps: job.steps.slice(0, 2) },
    { steps: [...job.steps.slice(0, 2), { name: "Try", conclusion: "skipped" }] }])
    assert.equal(read({ jobs: () => [{ ...job, ...change }] }), undefined);
  for (const change of [{ code: 1 }, { passed: 19 }, { failed: 1 }, { skipped: 1 }, { unmet: ["x"] }, { notTriedCount: 1 },
    { notTried: ["x"] }, { is: "install" }, { proof: { ...proof, commit } }, { proof: { ...proof, times: 19 } }, { proof: undefined }])
    assert.equal(read({ log: () => line(change) }), undefined);
  for (const text of ["", "TRIED {", line() + line({ failed: 1 }), line({ failed: 1 }) + line()]) assert.equal(read({ log: () => text }), undefined);
  assert.deepEqual(credits(read(), head, tree), []);
  assert.deepEqual(credits(read(), commit, judge), []);
  assert.deepEqual(credits({ commit, tree, runs: [{ keys: [hash] }] }, commit, tree), []);
  assert.deepEqual(forGroup({ GITHUB_EVENT_NAME: "push", REPETITIONS: JSON.stringify(read()) }), []);
  assert.deepEqual(forGroup({ GITHUB_EVENT_NAME: "merge_group", REPETITIONS: "partial" }), []);
});

test("Git compares the full joined tree including product, dependencies and the test itself", t => {
  const { cwd, git } = fixture(t);
  git("init", "-q");
  const save = () => { git("add", "."); git("-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "Change"); return git("rev-parse", "HEAD"); };
  writeFileSync(join(cwd, "test.rs"), "passes");
  const at = save();
  const check = now => read({ commit: now, git: (...args) => git(...args.map(arg => arg.replace(head, at))) });
  assert(check(at));
  for (const file of ["product.rs", "Cargo.lock", "test.rs"]) {
    git("checkout", "-q", "--detach", at);
    writeFileSync(join(cwd, file), "changed");
    assert.equal(check(save()), undefined);
  }
});

test("a credit covers only the extra copies and only after a normal execution", () => {
  const first = "Rust: the tests", repeat = "Rust: new and changed tests, 5 times";
  const plan = { commit, since: judge, guarded: [], steps: [first, repeat].map(name => ({ name, kind: "rust", seconds: 1 })) };
  const check = (verified, normal = [key], extra = [], other = {}) => gaps({ plan, commit, verified, told: [{ commit, since: judge, guarded: [], late: [],
    part: "rust", everyStep: [first, repeat], steps: [first, repeat].map(name => ({ name, is: "pass", share: {
      all: [key], ran: name === first ? normal : extra, untried: [], ...name === first && other } })) }] });
  assert.deepEqual(check([hash]), []);
  assert.deepEqual(check([], [key], Array(5).fill(key)), []);
  for (const wrong of [check([]), check([digest("other")]), check([hash], []), check([hash], [key], [key]),
    check([hash], [key], [], { skipped: [key] }), check([hash], [key], [], { untried: ["a a"] })]) assert(wrong.length);
});

const pages = "web/tests/browser/ask.spec.ts", rust = "journeys/a.rs", docs = "docs/notes.md";
const encoded = value => Buffer.from(JSON.stringify(value)).toString("base64");
const normal = { result: "success", outputs: { commit, state: "success", passed: "40", red: encoded([]) } };
const skipped = { result: "skipped", outputs: {} };
const prefix = "Group on Linux / ";
function observed(plan) {
  const jobs = [...plan.run, ...plan.skip, ...plan.mac].map((name, i) => ({ name: (i >= 31 ? "Group on Mac / " : prefix) + name,
    run_id: 1, head_sha: commit, status: "completed", conclusion: "success", started_at: "2027-01-01T00:00:00Z",
    completed_at: plan.skip.includes(name) ? "2027-01-01T00:03:00Z" : "2027-01-01T00:01:00Z" }));
  return { jobs, run: 1, commit, decision: "success", needs: structuredClone({ linux: normal, retry: skipped, mac: plan.mac.length ? normal : skipped, second: skipped }) };
}

test("only known inputs with no strict request can cut jobs, and the platform stays", () => {
  for (const file of ["gone", ".github/workflows/queue.yml", "Cargo.lock", "crates/core/Cargo.toml", "web/package.json",
    "web/playwright.config.ts", "web/pnpm-lock.yaml", "scripts/check.mjs", "mise.toml", "crates/a/build.rs", "docs/a.yml"]) {
    assert.deepEqual(affected([file, pages], []).skip, [], file);
  }
  assert.deepEqual(affected([docs], []).run, ["lint", "small"]);
  assert.deepEqual(affected([pages], [], true).skip, []);
  for (const area of ["data", "rights", "start"]) assert.deepEqual(affected([docs], [area]).skip, []);
  for (const reason of ["mac", "start"]) {
    const plan = affected([docs], [reason]);
    assert.equal(plan.mac.length, 5);
    const actual = observed(plan);
    assert(compare(plan, actual).comparable);
    actual.needs.mac = skipped;
    assert.equal(compare(plan, actual).comparable, false);
  }
  for (const file of ["crates/host/src/types/page.rs", "crates/store/src/threads/limit.rs"]) {
    const { run } = affected([file], []);
    for (const kind of Object.keys(GROUP)) assert(run.includes(kind + ":1/" + GROUP[kind]));
  }
});

test("the second entry includes the first and exposes a failure seen only together, even after twenty replays", () => {
  const earlier = affected([rust], []), later = affected([pages], []), both = affected([rust, pages], []);
  assert(!later.run.includes("service") && !earlier.run.includes("pages:1/9"));
  for (const name of [...earlier.run, ...later.run]) assert(both.run.includes(name));
  assert.deepEqual(compare(earlier, observed(earlier)).missed, []);
  assert.deepEqual(compare(later, observed(later)).missed, []);
  const actual = observed(both);
  actual.needs.linux.outputs.red = encoded(["service"]);
  assert.deepEqual(compare(both, actual).failures, [prefix + "service"]);
  assert.deepEqual(compare(both, actual).missed, []);
  assert.deepEqual(compare(later, actual).missed, [prefix + "service"]);
  actual.jobs.find(job => job.name === prefix + "service").conclusion = "failure";
  actual.needs.linux.outputs.red = encoded([]);
  actual.decision = "failure";
  assert.deepEqual(compare(later, actual).missed, [prefix + "service"]);
});

test("skips, stale results and a withdrawn queue entry give no estimate or clean comparison", () => {
  const plan = affected([docs], []);
  for (const damage of [one => one.jobs.shift(), one => one.jobs.push(one.jobs[0]), one => one.jobs[0].conclusion = "skipped",
    one => one.jobs[0].head_sha = judge, one => one.jobs[0].run_id++, one => one.needs.linux = skipped,
    one => one.needs.linux.outputs.commit = head, one => one.decision = "failure", one => one.needs.linux.outputs.passed = "0"]) {
    const actual = observed(plan);
    damage(actual);
    const answer = compare(plan, actual);
    assert.deepEqual([answer.comparable, answer.missed, answer.estimatedMinutesSaved], [false, null, undefined]);
  }
});

test("runner minutes add, elapsed savings use the last finishing job and retries stay visible", () => {
  const plan = affected([docs], []), actual = observed(plan), good = compare(plan, actual);
  assert.deepEqual([good.runnerMinutes, good.estimatedRunnerMinutesSaved, good.estimatedMinutesSaved], [89, 87, 2]);
  actual.needs.retry = normal;
  actual.needs.linux.outputs.state = "error";
  const retry = compare(plan, actual);
  const all = summarize([{ ...good, mergeMinutes: 5 }, { ...good, mergeMinutes: 9 }, retry]);
  assert.deepEqual([all.retries, all.unknown, all.medianMergeMinutes, all.estimatedMedianMergeMinutes], [1, 1, 7, 5]);
});

test("the observer is after the decision, and only review passes the same evidence to both Linux attempts", () => {
  const read = name => readFileSync(new URL("../../.github/workflows/" + name + ".yml", import.meta.url), "utf8");
  const queue = read("queue");
  assert.match(queue, /gate before\n +- name: Verify earlier repeats[^]*CHAIN: \$\{\{ steps.ask.outputs.chain \}\}/);
  assert.equal(queue.split("repetitions: ${{ needs.review.outputs.repetitions }}").length, 3);
  assert.match(queue, /gate "\$WHEN"\n +- name: Compare[^]*continue-on-error: true[^]*shadow.mjs/);
  assert.match(read("github"), /REPETITIONS: \$\{\{ inputs.repetitions \}\}/);
  assert.match(read("try"), /run-name: Try \$\{\{ inputs.commit \}\} in place/);
});

function fixture(t) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "queue-")));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { HOME: cwd, PATH: cwd + ":/usr/bin:/bin" };
  const run = (cmd, args, more = {}) => execFileSync(cmd, args, { cwd, env: { ...env, ...more }, encoding: "utf8" }).trim();
  const write = (name, text) => writeFileSync(join(cwd, name), text, { mode: text.startsWith("#!") ? 0o755 : 0o644 });
  return { cwd, write, git: (...args) => run("git", args), node: (args, env) => run(process.execPath, args, env) };
}

test("the Rust wrapper records all twenty copies and the worker leaves only that case out of repeats", t => {
  const { cwd, write, node } = fixture(t);
  cpSync(new URL("../", import.meta.url), join(cwd, "scripts"), { recursive: true });
  const target = { name: "a", kind: ["test"], src_path: join(cwd, rust) };
  const metadata = { target_directory: join(cwd, "target"), packages: [{ name: "a", targets: [target] }] };
  const built = { executable: join(cwd, "cases"), profile: { test: true }, target, manifest_path: join(cwd, "Cargo.toml") };
  write("cargo", `#!/bin/sh
if [ "$1" = metadata ]; then echo '${JSON.stringify(metadata)}'; else echo '${JSON.stringify(built)}'; fi`);
  write("cases", `#!/bin/sh
if [ "$1" = --list ]; then
  if [ "$4" != --ignored ]; then echo 'a: test'; echo 'b: test'; fi
else echo 'test result: ok. 1 passed; 0 failed;'
fi`);
  const log = node(["scripts/try.mjs", "--play"], { RUNNER_TEMP: cwd, COMMIT: head, WHAT: JSON.stringify({ tests: [key], times: 20 }) });
  const keys = credits(read({ log: () => log }), commit, tree);
  assert.deepEqual(keys, [hash], log);
  const play = times => {
    node(["scripts/rust-tests.mjs", "--part", "1/1", "--times", times, "--verified", JSON.stringify(keys), "--write", "out", "--", "--workspace"]);
    return JSON.parse(readFileSync(join(cwd, "out"))).share;
  };
  const extra = play("5");
  assert.deepEqual(extra.all, [key, rust + " b"]);
  assert.deepEqual(extra.ran, Array(5).fill(rust + " b"));
  assert.deepEqual(play("1").ran.sort(), extra.all);
});

test("the decision reads the pinned chain from Git, even when the earlier entry landed, and refuses a withdrawn entry", t => {
  const { cwd, write, node, git } = fixture(t);
  const save = () => { git("add", "."); git("-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "Change"); return git("rev-parse", "HEAD"); };
  git("init", "-q");
  write("README.md", "old");
  const judge = save();
  mkdirSync(join(cwd, "web/tests/browser"), { recursive: true });
  write(pages, "test('a', () => {});");
  const earlier = save();
  write("README.md", "new");
  const commit = save(), chain = { judge, links: [{ commit: earlier }, { commit }] };
  const actual = observed(affected([pages, "README.md"], []));
  actual.needs.review = { result: "success", outputs: { chain: JSON.stringify(chain), judge, parent: earlier, division: "group", scope: "[]", mac: "no" } };
  actual.needs.linux.outputs.commit = commit;
  for (const job of actual.jobs) job.head_sha = commit;
  write("gh", `#!/bin/sh\necho '${JSON.stringify({ jobs: actual.jobs, total_count: actual.jobs.length })}'`);
  const read = scope => JSON.parse(node([new URL("shadow.mjs", import.meta.url).pathname], {
    JOBS: JSON.stringify(actual.needs), SCOPE: scope, DECISION: "success", GITHUB_RUN_ID: "1", GITHUB_RUN_ATTEMPT: "1",
    GITHUB_SHA: commit, GITHUB_STEP_SUMMARY: join(cwd, "summary"),
  }).slice("SHADOW ".length));
  const report = read("[]");
  assert.equal(report.runId, 1);
  assert(report.comparable && report.run.includes("pages:1/9") && report.skip.includes("service"), JSON.stringify(report));
  assert.deepEqual(read('["rights"]').skip, []);
  assert.equal(read("").comparable, false);
  actual.needs.review.outputs.parent = judge;
  assert.equal(read("[]").reason, "stale group");
});

test("a phone try cannot cover desktop or split a serial group", () => {
  const all = ["phone a", "phone b", "desktop a"], same = test => test, screen = test => test.split(" ")[0];
  const known = new Set([digest("phone a")]);
  assert.deepEqual(remainingPages(all, known, same, same), all.slice(1));
  assert.deepEqual(remainingPages(all, known, same, screen), all);
  known.add(digest("phone b"));
  assert.deepEqual(remainingPages(all, known, same, screen), ["desktop a"]);
});

test("the review reads GitHub at the pinned judge and hands nothing to a changed group or on API failure", t => {
  const { cwd, git, node, write } = fixture(t);
  git("init", "-q");
  const save = () => { git("add", "."); git("-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "Change"); return git("rev-parse", "HEAD"); };
  write("README.md", "old");
  const base = save();
  mkdirSync(join(cwd, "journeys"));
  write(rust, "test");
  const branch = save();
  git("checkout", "-q", "--detach", base);
  const runOf = { ...run, head_sha: base, display_title: "Try " + branch + " in place 1" };
  const tried = line({ proof: { ...proof, commit: branch } });
  const env = { CHAIN: JSON.stringify({ judge: base, links: [{ head: branch, commit: branch }] }), GITHUB_REPOSITORY: "a/b", GITHUB_OUTPUT: join(cwd, "output") };
  const review = () => {
    write("output", "");
    node([new URL("repetitions.mjs", import.meta.url).pathname], env);
    return readFileSync(env.GITHUB_OUTPUT, "utf8");
  };
  write("gh", `#!/bin/sh
case "$2" in
  */workflows/try.yml/runs*) echo '${JSON.stringify({ workflow_runs: [runOf] })}' ;;
  */runs/3/attempts/1/jobs) echo '${JSON.stringify({ jobs: [{ ...job, head_sha: base }] })}' ;;
  */jobs/4/logs) echo '${tried}' ;;
  *) exit 1 ;;
esac`);
  const sent = JSON.parse(review().slice("proof=".length));
  assert.deepEqual(credits(sent, branch, git("rev-parse", branch + "^{tree}")), [hash]);
  assert.deepEqual(credits(sent, base, sent.tree), []);
  write("gh", "#!/bin/sh\nexit 1");
  assert.equal(review(), "");
});
