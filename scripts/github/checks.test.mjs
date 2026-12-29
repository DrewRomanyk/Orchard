// Guards rights: which result a commit gets at GitHub
// node --test scripts/github/checks.test.mjs
// How a check at GitHub ended, what it plays, and how two whole runs are compared.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AT_GITHUB, coveredBy, hasRepeated, read, testsIn, UNDER_LOAD, WHOLES } from "../what-ran.mjs";
import { ORIGINS, TRUNK } from "../trunk.mjs";
import { choose, judge } from "./checks.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PUSH = { repository: { full_name: "a/b" } };
const ofPull = (ref, full_name = "a/b") => ({ ...PUSH, pull_request: { head: { ref, repo: { full_name } } } });
const report = (rows, { runs = "only what the changes need", left = "The Mac's part. On a Mac: x" } = {}) => `${rows.map(([is, name, said]) => `\n== ${name}: do it\n${said}\n${is.padEnd(4)}    1.0 s  ${name}\n`).join("")}
What ran: ${runs}, 1.0 s:
${rows.map(([is, name]) => `${is.padEnd(7)}    1.0 s  ${name}`).join("\n")}

Left out, so this is not the whole suite:
  ${left}
`;
const GOOD = ["pass", "Web", "pass 12\nfail 0\nskipped 2"];
const BAD = ["FAIL", "Rust: the tests", "test one::breaks ... FAILED\n---- one::breaks stdout ----\nthread 'x' panicked at y:\nleft is not right\ntest result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 1.00s"];

test("only a check that says of each step that it passed has passed", () => {
  const runs = "only what the changes need";
  const of = (code, log, more) => judge({ code, log, runs, ...more });
  assert.deepEqual(of(0, report([GOOD])), { state: "success", title: "Passed only what the changes need: 12 tests, 2 skipped, in 1 min. Without the Mac's part", text: "How long each step took:\npass        1.0 s  Web\n\nLeft out here:\n  The Mac's part. On a Mac: x" });
  assert.match(of(0, report([GOOD], { left: "The Mac's part, which this change needs. Because of a.mjs. On a Mac: x" })).title, /The Mac's part matters here$/);
  for (const [code, log, state, title] of [
    [137, report([GOOD]), "error", /^No result: it was stopped/],
    [null, report([GOOD]), "error", /^No result: it was stopped/],
    [73, "", "error", /^No result: the disk is too full/],
    [0, "", "failure", /does not say that everything passed/],
    [0, report([]), "failure", /does not say/],
    [0, report([GOOD], { runs: "everything but the browser tests" }), "failure", /does not say/],
    [0, report([["pass", "Format", ""]]), "failure", /does not say/],
    [0, report([GOOD, ["not run", "Lint", ""]]), "failure", /does not say/],
    [0, report([["pass", "Web", "pass 12\nfail 1"]]), "failure", /does not say/],
    [0, report([GOOD, BAD]), "failure", /^Failed: Rust: the tests$/],
    [1, report([GOOD]), "failure", /^Failed with 1 before/],
    [1, "ERR_PNPM_OUTDATED_LOCKFILE", "failure", /^Failed with 1 before/],
  ]) {
    const its = of(code, log);
    assert.equal(its.state, state, its.title);
    assert.match(its.title, title);
  }
});

test("a quick check says whether the Mac's part matters, and its words fit into a status", () => {
  const { state, title } = judge({ code: 0, runs: "the quick check", log: report([["pass", "Web", "pass 12345\nfail 0\nskipped 123"]], { runs: "the quick check", left: "The Mac's part, which this change needs. Because of a.mjs. On a Mac: x" }) });
  assert.deepEqual([state, title], ["success", "Passed the quick check: 12345 tests, 123 skipped, in 1 min. The Mac's part matters here"]);
  assert(title.length <= 140, `${title.length}`);
  assert(hasRepeated({ state, description: title }));
  assert(!hasRepeated({ state: "failure", description: title }) && !hasRepeated(undefined));
});

test("a quick check without a single test passed only if it says itself that the change needs none", () => {
  const SAYS = "No test is needed for this change, and each of its 2 steps passed.", steps = [["pass", "Repository", "checked"], ["pass", "Format", ""]];
  const of = ({ code = 0, says = SAYS, rows = steps, runs = "the quick check", asked = "the quick check", left } = {}) => judge({ code, runs: asked, log: report(rows, { runs, left }).replace("\n\nLeft out", `\n\n${says}\n\nLeft out`) });
  const { state, title, text } = of();
  assert.deepEqual([state, title], ["success", "Passed the quick check: 0 tests, because this change needs none. Without the Mac's part"]);
  assert(hasRepeated({ state, description: title }) && text.includes(SAYS), text);
  for (const [name, one] of Object.entries({
    "nobody says so": { says: "" },
    "a step is missing": { rows: steps.slice(1) },
    "there is a step more": { rows: [...steps, ["pass", "Web", ""]] },
    "no step ran": { rows: [], says: SAYS.replace("2", "0") },
    "a step did not run": { rows: [steps[0], ["not run", "Format", ""]] },
    "it ended badly all the same": { code: 1 },
    "a test failed": { rows: [["pass", "Repository", "pass 0\nfail 1"], steps[1]] },
    "a test was skipped": { rows: [["pass", "Repository", "pass 0\nfail 0\nskipped 1"], steps[1]] },
    "it was the whole": { runs: "the whole", asked: "the whole" },
    "a step said it and not the check": { says: "", rows: [["pass", "Repository", SAYS], steps[1]] },
  })) assert.equal(of(one).state, "failure", name);
  for (const code of [75, 76, 137, null]) assert.equal(of({ code }).state, "error", "cut or replaced");
  assert.equal(judge({ code: 0, runs: "the quick check", log: "" }).state, "failure", "an empty log");
});

test("a quick check that repeated only some of its new tests does not say that it did, and one of a strict change names what it ran all of", () => {
  const more = { runs: "the quick check", left: "The Mac's part, which this change needs. Because of a.mjs. On a Mac: x" }, many = ["pass", "Web", "pass 12345\nfail 0\nskipped 123"];
  const of = (code, line, ...rows) => judge({ code, runs: "the quick check", log: report(rows, more).replace("\n\nLeft out", `\n\n${line}\n\nLeft out`) });
  const all = of(0, "Repeated: 12 of 12 new and changed tests", many);
  assert(hasRepeated({ state: all.state, description: all.title }), all.title);
  const some = of(0, "Repeated: 1200 of 1234 new and changed tests. Not repeated: a b, c d", many);
  assert.equal(some.title, "Passed the quick check, repeated 1200 of 1234: 12345 tests, 123 skipped, in 1 min. The Mac's part matters here");
  assert(some.title.length <= 140 && some.state === "success" && !hasRepeated({ state: some.state, description: some.title }), `${some.title.length}`);
  assert.match(some.text, /^Repeated: 1200 of 1234 .*Not repeated: a b, c d$/m);
  const strict = of(0, "Repeated: 1200 of 1234 new and changed tests. Not repeated: a b, c d\n\nAll that guards data, rights, start ran.", many), whole = of(0, "All that guards rights ran.", many);
  assert.match(strict.title, /^Passed the quick check, all of data, rights, start, repeated 1200 of 1234: 12345 tests, 123 skipped, in 1 min\. /);
  assert(strict.title.length <= 140, `${strict.title.length}`);
  assert.match(whole.title, /^Passed the quick check, all of rights: /);
  const says = ({ state, title }) => ({ state, description: title });
  assert.deepEqual([strict, whole, some].map(one => [coveredBy(says(one)), hasRepeated(says(one))]), [[["data", "rights", "start"], false], [["rights"], true], [[], false]]);
  assert.deepEqual(coveredBy({ state: "failure", description: strict.title }), []);
  assert.deepEqual(coveredBy({ state: "success", description: "Passed the whole: 5 tests" }), ["data", "rights", "start"]);
  // A test can print the same words.
  const large = "All that guards data ran.", printed = ["pass", "Script", `${large}\nRepeated: 1 of 1 new and changed tests\npass 5`];
  const beside = of(0, "Repeated: 1200 of 1234 new and changed tests. Not repeated: a b, c d", printed);
  assert.equal(beside.title, some.title.replace("12345 tests, 123", "5 tests, 0"));
  assert(!beside.text.includes(large) && !beside.text.includes("1 of 1"), beside.text);
  assert.match(of(1, large, many, BAD).title, /^Failed: Rust: the tests$/);
});

test("a failure names its steps and tests, with a part of what each said", () => {
  const { title, text } = judge({ code: 1, runs: "only what the changes need", log: report([GOOD, BAD, ["not run", "Rust: lint", ""], ["FAIL", "Long", `${"x".repeat(200)}\n`.repeat(5000)]]) });
  assert.equal(title, "Failed: Rust: the tests, Long");
  for (const part of ["failed: one::breaks", "left is not right", "Not run, because something before it failed: Rust: lint", "The Mac's part"]) assert(text.includes(part), text);
  assert(text.length < 6000, `${text.length}`);
});

test("a test of node that failed is named with why, also where node writes no colors", () => {
  const folder = mkdtempSync(join(tmpdir(), "orchard-tap-"));
  try {
    writeFileSync(join(folder, "a.test.mjs"), `import assert from "node:assert"; import { describe, test } from "node:test";
      test("good", () => {}); describe("a group", () => { test("one # breaks", () => assert.equal(1, 2, "left is not right")); test("two breaks", () => { throw new Error("why"); }); });`);
    const { stdout } = spawnSync(process.execPath, ["--test", "--test-reporter", "tap", join(folder, "a.test.mjs")], { encoding: "utf8", env: { PATH: process.env.PATH } });
    const { text } = judge({ code: 1, runs: "the quick check", log: report([["FAIL", "Script: merge", stdout]]) });
    assert.match(text, /^== Script: merge: not ok 1 - one \\# breaks {2}left is not right\nfailed: one # breaks\nfailed: two breaks\n\n/);
    assert.match(text, /error: 'left is not right'[^]*a\.test\.mjs[^]*error: 'why'/);
    assert.doesNotMatch(text, /node:internal|duration_ms/);
    writeFileSync(join(folder, "a.test.mjs"), 'throw new Error("cannot begin");');
    const ended = spawnSync(process.execPath, ["--test", "--test-reporter", "tap", join(folder, "a.test.mjs")], { encoding: "utf8", env: { PATH: process.env.PATH } });
    assert.match(judge({ code: 1, runs: "the quick check", log: report([["FAIL", "Script: merge", ended.stdout]]) }).text, /^failed: .*a\.test\.mjs$[^]*cannot begin/m);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("a failure of a Rust test is told from what a test says that passed", () => {
  const said = `     Running a.rs (x)
---- one a::fine stdout ----
thread 'x' panicked at a:1:
on purpose

successes:
test a::wrong ... FAILED
---- one a::wrong stdout ----
running 1 test
test a::wrong ... FAILED
---- a::wrong stdout ----
thread 'y' panicked at b:2:
left is not right
---- one a::other stdout ----
fine too

The longest: one a::fine 1.0 s

failures:
    one a::wrong

test result: FAILED. 2 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 1.00s`;
  const { text } = judge({ code: 1, runs: "only what the changes need", log: report([["FAIL", "Rust: the tests", said]]) });
  assert.match(text, /^== Rust: the tests: thread 'y' panicked at b:2: {2}left is not right\nfailed: one a::wrong\n\n/);
  assert.doesNotMatch(text, /on purpose|fine too/);
});

test("main never passes with a test that failed once, and its report begins with what is real", () => {
  const once = report([GOOD, ["once", "Rust: the tests", "test result: FAILED. 1 passed; 1 failed;"]], { runs: "the whole" });
  assert.equal(judge({ code: 0, log: once, runs: "the whole" }).state, "failure");
  const of = verdict => judge({ code: 1, log: report([GOOD, BAD], { runs: "the whole" }).replace("\nWhat ran:", `\nThe verdict: FAILED: ${verdict}\nRed\n\nWhat ran:`), runs: "the whole" });
  const { state, title, text } = of("1 test passed in all tries, and still counts");
  assert.deepEqual([state, title], ["failure", "Red by chance only: 1 test passed in all tries"]);
  for (const verdict of ["1 test failed again, which is real. 1 test passed in all tries, and still counts", "4 tests passed in all tries, and still counts", "1 step failed without the name of a test"]) {
    assert.equal(of(verdict).title, "Red, and real: Rust: the tests", verdict);
  }
  assert.match(text, /^The verdict: FAILED: 1 test passed in all tries, and still counts\nRed\n\n== Rust: the tests/);
});

test("main gets the whole and a pull request the quick check, with all of an area that its text names", () => {
  assert.deepEqual(choose(PUSH), { runs: "the whole", flags: ["--browser"] });
  const saying = (body) => ({ ...PUSH, pull_request: { ...ofPull("x").pull_request, body } });
  assert.deepEqual(choose(saying("Why\r\n\r\nStrict: rights, data\r\n")).flags, ["--quick", ORIGINS, "--browser", "--strict", "data,rights"]);
  assert.deepEqual(choose(saying("Strict: $(id)")).flags.at(-1), "data,rights,start", "never a word of the text itself");
  assert.equal(choose(saying("Strict: no")).flags.length, 3);
  for (const name of ["web/new", "train/$(id)", "train/one --whole", "train/--whole", "a\ntrain/one"]) {
    assert.deepEqual(choose(ofPull(name)), { runs: "the quick check", flags: ["--quick", ORIGINS, "--browser"] });
  }
  // Whatever branch it goes into, only `main` counts, and no name of a branch reaches a command.
  for (const ref of ["next", "main", "--whole", undefined]) assert.equal(choose({ ...PUSH, pull_request: { ...ofPull("x").pull_request, base: { ref } } }).flags[1], ORIGINS);
});

test("only trunk.mjs says what every change merges into, and the workflows begin for that one", () => {
  for (const [file, event] of [["github", "pull_request"], ["main", "push"], ["loaded", "push"]]) {
    const text = readFileSync(join(ROOT, `.github/workflows/${file}.yml`), "utf8");
    assert.equal(new RegExp(`^ {2}${event}:\\n {4}branches: \\[(.+)\\]$`, "m").exec(text)[1], TRUNK, file);
  }
  assert(readFileSync(join(ROOT, ".github/workflows/github.yml"), "utf8").includes(` +refs/heads/${TRUNK}:${ORIGINS} `));
  const others = execFileSync("git", ["ls-files", "scripts/*.mjs"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(file => file && existsSync(join(ROOT, file)) && !/\.test\.mjs$|\/trunk\.mjs$/.test(file));
  assert(others.length > 20);
  assert.deepEqual(others.filter(file => /origin\/(next|main)\b|heads\/(next|main)\b/.test(readFileSync(join(ROOT, file), "utf8").replaceAll(/^\s*\/\/.*$/gm, ""))), []);
});

/** All of them, because a list lacks what one of them imports later. */
const scriptsTo = repo => cpSync(join(ROOT, "scripts"), join(repo, "scripts"), { recursive: true, filter: from => statSync(from).isDirectory() || from.endsWith(".mjs") });

/** A folder with programs of its own, which goes at the end. */
async function inside(what) {
  const root = mkdtempSync(join(tmpdir(), "checks-"));
  const write = (name, text) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
    if (name.startsWith("bin/")) chmodSync(join(root, name), 0o755);
  };
  const read = name => existsSync(join(root, name)) ? readFileSync(join(root, name), "utf8") : "";
  try {
    return await what({ root, write, read, env: { ...process.env, HOME: join(root, "home"), PATH: `${join(root, "bin")}:${process.env.PATH}` } });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const quick = rows => report(rows, { runs: "the quick check" });

/** What each kind of step says of a test that passed, one that was skipped and one that failed. */
const SAY = {
  "Rust: the tests, 1 of 2": "---- one a::good stdout ----\ntest a::good ... ok\n---- its::own stdout ----\ntest a::bad ... FAILED\n---- one a::bad stdout ----\nleft\n\nThe longest: one a::good 1.0 s\n---- one slow ignored ----\n\ntest result: FAILED. 1 passed; 1 failed; 1 ignored; 0 measured",
  "Rust: the tests, 2 of 2": "---- two b stdout ----\nok\n\ntest result: ok. 1 passed; 0 failed; 0 ignored; 0 measured",
  "Script: merge": "ok 1 - it (goes) # 5\n  ---\n  duration_ms: 1\n  type: 'test'\n  ...\n    ok 1 - inner\n      ---\n      duration_ms: 1\n      type: 'test'\n      ...\nok 2 - a group\n  ---\n  duration_ms: 1\n  type: 'suite'\n  ...\nnot ok 3 - it breaks\nok 4 - light # SKIP Too few processors\n# pass 2\n# fail 1\n# skipped 1",
  "Browser: test:browser": "  ✓    1 [desktop] › tests/a.spec.ts:1:1 › it is (whole) (1.2s)\n  -    2 [phone] › tests/a.spec.ts:1:1 › it is (whole)\n  ✘    3 [phone] › tests/a.spec.ts:9:1 › it breaks (20ms)\n\n  1 failed\n  1 skipped\n  1 passed (3.0s)",
  "Contracts": "FAIL: test_c (a.B.test_c)\nwhy: so\nskipped test_b (a.B.test_b): no: such thing\npassed test_a (a.B.test_a)\nRan 3 tests in 1.000s\n\nFAILED (failures=1, errors=0, skipped=1)",
  "Web": ".\npassed it says: yes\n.\nskipped it waits\npass 1\nfail 0\nskipped 1",
};

test("a whole run names each test once with how it ended, and a step that names fewer than it counts says so", () => {
  // The page is built first, and "Web" ends last, so all the others stand between them.
  const log = its => report([["pass", "Web: build the page", ""], ...Object.entries({ ...SAY, ...its }).map(([name, said]) => [/failed;|# fail 1|1 failed|FAILED/.test(said) ? "FAIL" : "pass", name, said])], { runs: "the whole" });
  const { passed, failed, skipped } = read(log());
  assert.deepEqual([passed, failed, skipped], [7, 4, 5]);
  assert.deepEqual(testsIn(log()), [
    "failed  Browser: test:browser  [phone] › tests/a.spec.ts:9:1 › it breaks", "failed  Contracts  test_c (a.B.test_c)", "failed  Rust: the tests  one a::bad", "failed  Script: merge  it breaks",
    "pass  Web: build the page",
    "passed  Browser: test:browser  [desktop] › tests/a.spec.ts:1:1 › it is (whole)", "passed  Contracts  test_a (a.B.test_a)", "passed  Rust: the tests  one a::good", "passed  Rust: the tests  two b", "passed  Script: merge  inner", "passed  Script: merge  it (goes) # 5", "passed  Web  it says: yes",
    "skipped  Browser: test:browser  [phone] › tests/a.spec.ts:1:1 › it is (whole)", "skipped  Contracts  test_b (a.B.test_b)", "skipped  Rust: the tests  one slow", "skipped  Script: merge  light", "skipped  Web  it waits",
  ]);
  const lacks = "---- one a::good stdout ----\nNot tried: no systemd here\n---- one a::next stdout ----\nfine\ntest result: ok. 2 passed; 0 failed; 0 ignored; 0 measured";
  assert.deepEqual(testsIn(log({ "Rust: the tests, 1 of 2": lacks })).filter(one => one.includes("  Rust: ")), ["not tried  Rust: the tests  one a::good", "passed  Rust: the tests  one a::next", "passed  Rust: the tests  two b"]);
  assert.deepEqual(testsIn(log({ Contracts: "...\nRan 3 tests in 1.000s\n\nOK", Web: SAY.Web.replace("passed it says: yes\n", "") })).filter(one => / of /.test(one)), ["0 of 3 named  Contracts", "1 of 2 named  Web"]);
});

test("two whole runs of a commit are compared by name, and one that names nothing is no equal", () => inside(({ root, write, read, env }) => {
  scriptsTo(join(root, "repo"));
  const sha = "a".repeat(40), log = tests => ["##[group]Run", "\x1b[36;1mnode\x1b[0m", ...tests, "::x::"].map(line => `2026-12-29T00:00:00.0000000Z ${line}\r`).join("\n");
  const compare = (...logs) => {
    write("statuses", JSON.stringify(WHOLES.slice(0, logs.length).flatMap((context, at) => [{ context, state: "pending", target_url: null }, { context, state: "success", description: "Passed the whole", target_url: `https://github.com/a/b/actions/runs/${at + 1}` }])));
    logs.forEach((tests, at) => write(`log${at + 1}`, log(tests)));
    write("bin/gh", `#!/bin/sh\ncase "$2" in *statuses*) cat "${root}/statuses" ;; */runs/1/jobs*) echo '{"jobs":[{"id":3,"name":"Whole / Plan"},{"id":1,"name":"Whole / Result"}]}' ;; */runs/2/jobs*) echo '{"jobs":[{"id":7,"name":"Whole / Plan"},{"id":2,"name":"Whole / Result"}]}' ;; */jobs/*/logs) if [ "$3" != --allow-escape-sequences ]; then echo "it has colours; pass --allow-escape-sequences" >&2; exit 1; fi; id=\${2%/logs}; cat "${root}/log\${id##*/}" ;; esac\n`);
    return spawnSync(process.execPath, [join(root, "repo/scripts/github/names.mjs"), sha], { env, encoding: "utf8" });
  };
  const same = compare(["Test: passed  Web  one", "Test: pass  Format"], ["Test: passed  Web  one", "Test: pass  Format"]);
  assert.deepEqual([same.status, same.stdout.match(/^Only in .+$/gm)], [0, ['Only in "Linux at GitHub": 0', 'Only in "Linux under load": 0']], same.stderr);
  assert.equal(read("repo/target/names/aaaaaaaaa-Linux-under-load.txt"), "passed  Web  one\npass  Format\n");
  const other = compare(["Test: passed  Web  one"], ["Test: skipped  Web  one"]);
  assert.equal(other.status, 1);
  assert.match(other.stdout, /^Only in "Linux at GitHub": 1\n {2}passed {2}Web {2}one\n\nOnly in "Linux under load": 1\n {2}skipped {2}Web {2}one$/m);
  assert.equal(compare(["Test: 1 of 2 named  Web"], ["Test: 1 of 2 named  Web"]).status, 1);
  const twice = compare(["Test: passed  Web  one"], ["Test: passed  Web  one", "Test: passed  Web  one"]);
  assert.deepEqual([twice.status, twice.stdout.match(/^Only in .+$/gm)], [1, ['Only in "Linux at GitHub": 0', 'Only in "Linux under load": 1']], "a name that ran twice in one of them");
  assert.match(compare(["Test: passed  Web  one"], ["ok"]).stderr, /names no test/);
  assert.match(compare(["Test: passed  Web  one"]).stderr, /"Linux under load" has no result/);
}));
