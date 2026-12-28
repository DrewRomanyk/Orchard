// node --test scripts/github/checks.test.mjs
// What GitHub starts on the owner's computer, with stand-ins for GitHub, mise and systemctl. The lane is the real one, in a home of its own.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { coveredBy, GUARDS_OF, hasRepeated, SAFETY } from "../what-ran.mjs";
import { ORIGINS, TRUNK } from "../trunk.mjs";
import { choose, chooseGuards, judge, soFar } from "./checks.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PRIVATE = { repository: { full_name: "DrewRomanyk/Orchard", private: true } };
const ofPull = (ref, full_name = "DrewRomanyk/Orchard") => ({ ...PRIVATE, pull_request: { head: { ref, repo: { full_name } } } });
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
    [75, report([GOOD]), "error", /^No result: a newer check/],
    [76, report([GOOD]), "error", /^No result: it was stopped/],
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

test("which guards passed is said by a status of its own, and only by the last one that has a result", () => {
  const guards = (runs, ...rows) => judge({ code: 0, runs, log: report(rows, { runs }) }), many = ["pass", "Web", "pass 12345\nfail 0\nskipped 123"];
  const good = guards(`${GUARDS_OF} data, rights, start`, many), is = (description, state = "success", context = SAFETY) => ({ context, state, description });
  assert.match(good.title, /^Passed the guards of data, rights, start: 12345 tests, 123 skipped, in 1 min\. /);
  assert(good.title.length <= 140, `${good.title.length}`);
  for (const [statuses, areas] of [
    [[is(good.title)], ["data", "rights", "start"]], [[is("Passed the guards of rights: 5 tests")], ["rights"]], [[is("The guards run", "pending"), is(good.title)], ["data", "rights", "start"]],
    [[is("Failed: Web", "failure"), is(good.title)], []], [[is(good.title, "failure")], []], [[is(good.title, "success", "Linux")], []], [[is("Not needed: no file decides any of it")], []], [[], []],
    [[is("Passed the whole: 5 tests", "success", "Linux")], ["data", "rights", "start"]], [[is("Passed the whole: 5 tests", "failure", "Linux")], []],
  ]) assert.deepEqual(coveredBy(statuses), areas, JSON.stringify(statuses));
});

test("a quick check that repeated only some of its new tests does not say that it did", () => {
  const more = { runs: "the quick check", left: "The Mac's part, which this change needs. Because of a.mjs. On a Mac: x" }, many = ["pass", "Web", "pass 12345\nfail 0\nskipped 123"];
  const of = (code, line, ...rows) => judge({ code, runs: "the quick check", log: report(rows, more).replace("\n\nLeft out", `\n\n${line}\n\nLeft out`) });
  const all = of(0, "Repeated: 12 of 12 new and changed tests", many);
  assert(hasRepeated({ state: all.state, description: all.title }), all.title);
  const some = of(0, "Repeated: 1200 of 1234 new and changed tests. Not repeated: a b, c d", many);
  assert.equal(some.title, "Passed the quick check, repeated 1200 of 1234: 12345 tests, 123 skipped, in 1 min. The Mac's part matters here");
  assert(some.title.length <= 140 && some.state === "success" && !hasRepeated({ state: some.state, description: some.title }), `${some.title.length}`);
  assert.match(some.text, /^Repeated: 1200 of 1234 .*Not repeated: a b, c d$/m);
  // A test can print the same words.
  const printed = ["pass", "Script", `Repeated: 1 of 1 new and changed tests\npass 5`];
  const beside = of(0, "Repeated: 1200 of 1234 new and changed tests. Not repeated: a b, c d", printed);
  assert.equal(beside.title, some.title.replace("12345 tests, 123", "5 tests, 0"));
  assert(!beside.text.includes("1 of 1"), beside.text);
  assert.match(of(1, "Repeated: 1 of 1 new and changed tests", many, BAD).title, /^Failed: Rust: the tests$/);
});

test("while a check runs, the status says what it said last on its way", () => inside(async ({ root, write, read, env }) => {
  assert.equal(soFar("a\nSo far: x failed. The rest still runs.\nb\nSo far: y\n"), "So far: y");
  assert.equal(soFar(`So far: ${"x".repeat(500)}`).length, 140);
  assert.equal(soFar("a\n"), "");
  const repo = join(root, "repo"), git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd: repo, encoding: "utf8" }).trim();
  for (const name of ["first-wrong.mjs", "what-ran.mjs", "strict.mjs", "quick.mjs", "chance.mjs", "chance-issues.mjs", "repeat.mjs", "on-a-mac.mjs", "rust-files.mjs", "trunk.mjs", "github/checks.mjs"]) write(`repo/scripts/${name}`, readFileSync(join(ROOT, "scripts", name), "utf8"));
  // Without the real lane, so that this also runs on a Mac.
  write("repo/scripts/lane.mjs", `import { writeFileSync } from "node:fs";
export const [NO_RESULT, REPLACED] = [76, 75];
if (process.argv.includes("--with-input")) {
  writeFileSync(process.env.ORCHARD_CHECK_LOG, "So far: Web failed. The rest still runs.\\n");
  setTimeout(() => process.exit(1), 6500);
}`);
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "-m", "Begin");
  git("update-ref", `refs/remotes/${ORIGINS}`, "HEAD");
  write("event.json", JSON.stringify(ofPull("x")));
  write("bin/gh", `#!/bin/sh\nprintf '%s\\n' "$@" >> "${root}/said"\n`);
  mkdirSync(join(root, "temp"));
  const child = spawn(process.execPath, ["scripts/github/checks.mjs", "run"], { cwd: repo, stdio: "inherit", env: { ...env, SHA: git("rev-parse", "HEAD"), GITHUB_REPOSITORY: "a/b", GITHUB_EVENT_PATH: join(root, "event.json"), RUNNER_TEMP: join(root, "temp") } });
  assert.equal(await new Promise(done => child.on("close", done)), 0);
  assert.match(read("said"), /^api\nrepos\/a\/b\/statuses\/\w{40}\n--silent\n-f\ncontext=Linux\n-f\nstate=pending\n-f\ndescription=So far: Web failed\. The rest still runs\.\n$/);
}));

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

test("next never passes with a test that failed once, and its report begins with what is real", () => {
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

test("the job leaves what failed by chance on next for merge.mjs, and lists what nobody repaired", () => inside(async ({ root, write, read, env }) => {
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const again = [{ file: "a.rs", name: "it --> breaks", is: "held" }];
  const say = (outcome, issues) => {
    write("temp/outcome-Linux.json", JSON.stringify({ commit: sha, state: "failure", title: "Failed: x", text: "Why", ...outcome }));
    write("said", "");
    write("summary", "");
    write("bin/gh", `#!/bin/sh\nprintf '%s\\n' "$@" >> "${root}/said"\ncase "$2" in *issues*) ${issues} ;; esac\n`);
    const { status, stdout } = spawnSync(process.execPath, ["scripts/github/checks.mjs", "say"], { cwd: ROOT, encoding: "utf8", env: { ...env, SHA: sha, GITHUB_REPOSITORY: "a/b", GITHUB_SERVER_URL: "https://x", GITHUB_RUN_ID: "7", GITHUB_STEP_SUMMARY: join(root, "summary"), RUNNER_TEMP: join(root, "temp") } });
    return { status, stdout, asked: read("said") };
  };
  const late = [{ number: 5, state: "open", html_url: "x", body: `x\n\n<!-- chance ${JSON.stringify({ key: "a › b", commits: ["1"], until: "2026-01-01T00:00:00Z" })} -->` }, { number: 6, state: "closed", html_url: "y", body: null }];
  write("issues.json", late.map(one => JSON.stringify(one)).join("\n"));
  const one = say({ again }, `cat "${root}/issues.json"`);
  assert.equal(one.status, 1);
  assert.match(one.asked, /repos\/a\/b\/check-runs\n[^]*name=Failed by chance\n-f\nhead_sha=\w{40}\n-f\nconclusion=neutral\n[^]*<!-- again \[.*it --\\u003e breaks.*\] -->\n/);
  assert.doesNotMatch(one.asked, /PATCH|labels\[\]/, "it only reads the issues");
  assert.match(one.stdout, /Failed by chance, and nobody repaired it in time:\n {2}#5 a › b, since 2026-01-01/);
  const two = say({}, "exit 1");
  assert.doesNotMatch(two.asked, /check-runs/);
  assert.match(two.stdout, /Nobody could read which tests failed by chance/);
}));

test("next gets the whole, a pull request the quick check, and a strict one after that all that guards its areas", () => {
  assert.deepEqual(choose(PRIVATE), { branch: TRUNK, runs: "the whole", flags: ["--browser"], leaves: true });
  const saying = (body) => ({ ...PRIVATE, pull_request: { ...ofPull("x").pull_request, body } });
  const change = (file, decides = true) => [{ file, decides, testsGone: 0 }], areas = (body, changes = []) => chooseGuards(saying(body), changes)?.flags[1];
  assert.deepEqual(choose(saying("Strict: rights")).flags, ["--quick", ORIGINS, "--browser"], "the quick check stays quick");
  assert.deepEqual(chooseGuards(saying("Why\r\n\r\nStrict: rights, data\r\n"), []), { branch: "x", runs: "the guards of data, rights", flags: ["--guards", "data,rights", ORIGINS, "--browser"] });
  assert.equal(areas("Strict: $(id)"), "data,rights,start", "never a word of the text itself");
  assert.equal(areas("Strict: no", change("crates/store/src/schema.sql")), "data", "the text takes nothing away");
  assert.equal(areas("Strict: start", change("crates/store/src/schema.sql")), "data,start");
  for (const [body, changes] of [["Strict: no", []], [undefined, change("crates/store/src/schema.sql", false)], ["", change("scripts/merge.mjs")]]) assert.equal(chooseGuards(saying(body), changes), undefined);
  for (const name of ["web/new", "train/$(id)", "train/one --whole", "train/--whole", "a\ntrain/one"]) {
    assert.deepEqual(choose(ofPull(name)), { branch: name, runs: "the quick check", flags: ["--quick", ORIGINS, "--browser"] });
  }
});

test("only trunk.mjs says what every change merges into, and the workflow begins for that one", () => {
  const text = readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8"), named = event => new RegExp(`^ {2}${event}:\\n {4}branches: \\[(.+)\\]$`, "m").exec(text)[1].split(", ");
  assert.deepEqual(named("pull_request"), [TRUNK]);
  assert(named("push").includes(TRUNK));
  assert(text.includes(` +refs/heads/${TRUNK}:refs/remotes/${ORIGINS} `));
  const others = execFileSync("git", ["ls-files", "scripts/*.mjs"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(file => file && existsSync(join(ROOT, file)) && !/\.test\.mjs$|\/trunk\.mjs$/.test(file));
  assert(others.length > 20);
  assert.deepEqual(others.filter(file => /origin\/(next|main)\b|heads\/(next|main)\b/.test(readFileSync(join(ROOT, file), "utf8").replaceAll(/^\s*\/\/.*$/gm, ""))), []);
});

test("the workflow has the least rights and puts nothing from outside into a command", () => {
  const text = readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8").replaceAll(/^ *#.*$/gm, "");
  assert.deepEqual(/^permissions:\n((?: .+\n)+)/m.exec(text)[1].trim().split(/\n */), ["contents: read", "statuses: write", "checks: write", "issues: read"]);
  assert.equal(text.match(/permissions:/g).length, 1);
  assert.doesNotMatch(text, /pull_request_target|workflow_run|issue_comment|secrets|\buses:|self-hosted/);
  assert.deepEqual([...text.matchAll(/^ {2}(\w+):$/gm)].map(([, name]) => name), ["pull_request", "push", "check"]);
  assert.deepEqual([...text.matchAll(/runs-on: (.+)/g)].map(([, name]) => name), ["${{ github.event_name == 'push' && 'orchard-whole' || 'orchard-quick' }}"]);
  // Every `run`, in one line or in a block.
  const commands = [...text.matchAll(/^( *)(?:- )?run: (?:\|\n((?:\1 {2,}.*\n)+)|(.+)\n)/gm)].map(([, , block, line]) => block ?? line);
  assert.equal(commands.length, text.match(/\brun: /g).length);
  for (const one of commands) assert.doesNotMatch(one, /\$\{\{/);
  // The variables that a step gets have only what GitHub makes itself, or one of three words.
  const given = [...text.matchAll(/^ +([A-Z_]+): (.+)$/gm)].map(([, name, value]) => `${name} ${value}`);
  assert.deepEqual([...new Set(given)], ["SHA ${{ github.event.pull_request.head.sha || github.sha }}",
    "KIND ${{ github.event.action == 'labeled' && github.event.label.name != 'check' && 'nothing' || github.event.pull_request.draft && !contains(github.event.pull_request.labels.*.name, 'check') && 'draft' || 'check' }}", "GH_TOKEN ${{ github.token }}"]);
  // The guards only after a quick check that passed, and what became of them also if somebody cut them.
  const step = name => text.slice(text.indexOf(`- name: ${name}\n`)).split("\n").find(line => /^ {8}if: /.test(line)).trim();
  assert.equal(step("Guards"), "if: success() && env.KIND == 'check' && github.event_name == 'pull_request'");
  assert.equal(step("Result of the guards"), "if: always() && steps.guards.outcome != '' && steps.guards.outcome != 'skipped'");
  assert.deepEqual([...text.matchAll(/checks\.mjs ((?:run|say).*)$/gm)].map(([, what]) => what.split(";")[0]), ["run", "say", "run guards", "say guards"]);
  // GitHub and gh count a job that was skipped as good.
  assert.doesNotMatch(text, /^ {4}if:/m);
});

test("each push and the label get one check, and nothing else gets or stops one", () => {
  const text = readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8");
  assert.match(text, /^ {4}types: \[opened, reopened, synchronize, labeled\]$/m, "a draft that is ready starts no empty job before each merge");
  // Of what GitHub's expressions can do, these use only what JavaScript means by it too.
  const [group, name, kind] = [/^ {2}group: \$\{\{ (.+) \}\}$/m, /^ {4}name: \$\{\{ (.+) \}\}$/m, /^ {6}KIND: \$\{\{ (.+) \}\}$/m].map(one => {
    const expression = one.exec(text)[1].replaceAll("github.event.pull_request.labels.*.name", "labels").replaceAll(/(?<=[a-z_])\.(?=[a-z])/g, "?.");
    return new Function("github", "labels", "contains", `return ${expression}`);
  });
  for (const [action, { draft = false, labels = [], label }, is, says] of [
    ["opened", {}, "check", "Check"], ["synchronize", {}, "check", "Check"], ["labeled", { label: "check", labels: ["check"] }, "check", "Check"],
    ["opened", { draft: true }, "draft", "Not checked, because it is a draft"], ["synchronize", { draft: true, labels: ["other"] }, "draft", "Not checked, because it is a draft"],
    ["labeled", { draft: true, label: "check", labels: ["check"] }, "check", "Check"], ["synchronize", { draft: true, labels: ["check"] }, "check", "Check"],
    ["labeled", { label: "other", labels: ["other", "check"] }, "nothing", "Nothing new to check"], ["labeled", { draft: true, label: "other", labels: ["other"] }, "nothing", "Nothing new to check"],
  ]) {
    const github = { event_name: "pull_request", run_id: "own", event: { action, number: 7, ...(label && { label: { name: label } }), pull_request: { draft } } };
    const given = [github, labels, (all, one) => all.includes(one)], why = `${action} ${labels} ${draft}`;
    assert.equal(kind(...given), is, why);
    assert.equal(name(...given), says, why);
    assert.equal(group(...given), is === "nothing" ? "own" : 7, why);
  }
  const push = [{ event_name: "push", ref_name: "next", run_id: "own", event: {} }, [], () => false];
  assert.deepEqual([group(...push), name(...push), kind(...push)], ["next", "Check", "check"]);
});

test("a job that has nothing to check says so, and fails if it cannot tell", { skip: process.platform !== "linux" && "The runner is on Linux" }, () => inside(({ root, write, read, env }) => {
  const text = readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8");
  const [, block] = /name: Say what happens\n[\s\S]*?run: \|\n((?: {10}.*\n)+)/.exec(text);
  write("step.sh", block);
  for (const [kind, there, code, said] of [
    ["check", "", 0, /state=pending\n-f\ndescription=The check runs/], ["draft", "", 0, /state=pending\n-f\ndescription=Not checked, because it is a draft/],
    ["nothing", "0", 0, /state=pending\n-f\ndescription=Not checked\./], ["nothing", "1", 0, /^$/], ["nothing", undefined, 1, /^$/],
  ]) {
    write("said", "");
    write("bin/gh", `#!/bin/sh\ncase "$2" in */status) ${there === undefined ? "exit 1" : `echo ${there}`} ;; *) printf '%s\\n' "$@" > "${root}/said" ;; esac\n`);
    // As GitHub starts it.
    const { status } = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", join(root, "step.sh")], { env: { ...env, KIND: kind, SHA: "a", GITHUB_REPOSITORY: "a/b" } });
    assert.equal(status, code, `${kind} ${there}`);
    assert.match(read("said"), said);
  }
}));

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

test("a runner is installed with a token from the input, where nobody is signed in to GitHub", () => inside(({ root, write, read, env }) => {
  for (const name of ["gh", "systemctl", "loginctl"]) write(`bin/${name}`, `#!/bin/sh\necho "$*" >> "${root}/${name}"\necho yes\n`);
  write("bin/uname", "#!/bin/sh\necho second\n");
  const runner = "home/.local/share/orchard-checks/runner";
  // Already unpacked, so nothing is downloaded.
  for (const [name, text] of [["run.sh", "#!/bin/sh\n"], ["config.sh", `#!/bin/sh\necho "$ACTIONS_RUNNER_INPUT_TOKEN $*" >> "${root}/config"\n`]]) {
    write(`${runner}/${name}`, text);
    chmodSync(join(root, runner, name), 0o755);
  }
  const install = (http, input, ...more) => {
    write("bin/curl", `#!/bin/sh\nprintf ${http}\n`);
    return spawnSync("bash", [join(ROOT, "scripts/github/runner.sh"), "install", ...more], { env, input, encoding: "utf8" });
  };
  for (const [http, input, ...more] of [["200", "abc\n", "--token-from-input"], ["000", "abc\n", "--token-from-input"], ["404", "", "--token-from-input"], ["404", "a b\n", "--token-from-input"], ["404", "abc\n", "--other"]]) {
    assert.notEqual(install(http, input, ...more).status, 0, `${http} ${input} ${more}`);
    assert.equal(read("config") + read("systemctl"), "");
  }
  const { status, stderr } = install("404", "abc\n", "--token-from-input");
  assert.equal(status, 0, stderr);
  assert.match(read("config"), /^abc --unattended --url https:\/\/github\.com\/DrewRomanyk\/Orchard --name second --no-default-labels --labels orchard-quick /);
  assert.equal(read("gh"), "");
  assert.match(read("systemctl"), /restart orchard-checks/);
}));

test("one computer checks next, and it has that label before the other one loses it", () => inside(({ root, write, read, env }) => {
  write("bin/gh", `#!/bin/sh\necho "$*" >> "${root}/gh"\ncase "$*" in *per_page*) printf '7 athena\\n9 server\\n' ;; *runners/7/labels\\ --jq*) printf 'orchard-quick\\norchard-whole\\n' ;; esac\n`);
  const whole = (...more) => spawnSync("bash", [join(ROOT, "scripts/github/runner.sh"), "whole", ...more], { env, encoding: "utf8" });
  for (const more of [[], ["elsewhere"]]) {
    const { status, stderr } = whole(...more);
    assert.deepEqual([status, stderr], [2, "Name the computer that shall check next, one of these:\nathena\nserver\n"]);
  }
  assert.doesNotMatch(read("gh"), /-X/);
  assert.equal(whole("server").status, 0);
  assert.deepEqual(read("gh").split("\n").filter(line => line.includes("-X")), ["api -X POST repos/DrewRomanyk/Orchard/actions/runners/9/labels --silent -f labels[]=orchard-whole", "api -X DELETE repos/DrewRomanyk/Orchard/actions/runners/7/labels/orchard-whole --silent"]);
}));

const isLinux = process.platform === "linux";
describe("on a computer", { concurrency: true, skip: !isLinux && "Only Linux has the lane and the runner" }, () => {
  const cases = [
    { name: "a private repository", code: 0, http: "404" },
    { name: "one that is public by now", code: 1, http: "200", stops: true },
    { name: "one that was public at the event", code: 1, http: "404", event: { repository: { ...PRIVATE.repository, private: false } }, stops: true },
    { name: "one that nobody can tell", code: 1, http: "429" },
    { name: "no answer at all", code: 1, http: "000" },
    { name: "a fork", code: 1, http: "404", event: ofPull("x", "somebody/Orchard"), kind: "pull_request" },
    { name: "a fork that is gone", code: 1, http: "404", event: { ...PRIVATE, pull_request: { head: { ref: "x", repo: null } } }, kind: "pull_request" },
    { name: "a pull request of its own", code: 0, http: "404", event: ofPull("x"), kind: "pull_request" },
    { name: "another repository", code: 1, http: "404", repository: "somebody/Orchard" },
    { name: "an event of another repository", code: 1, http: "404", event: { repository: { full_name: "somebody/Orchard", private: true } } },
    { name: "another event", code: 1, http: "404", kind: "issue_comment" },
    { name: "an event that nobody can read", code: 1, http: "404", event: "{" },
    { name: "a full disk", code: 1, http: "404", more: { LIGHT_LEAST_FREE: "1000000" } },
    { name: "a disk that says nothing", code: 1, http: "404", df: "" },
    { name: "a used disk", code: 1, http: "404", more: { LIGHT_MOST_USED: "0" } },
  ];
  for (const { name, code, http, event = PRIVATE, kind = "push", repository = "DrewRomanyk/Orchard", stops = false, more, df } of cases) {
    test(`before a job: ${name} is ${code === 0 ? "allowed" : "refused, and no step runs, also none with always()"}`, () => inside(async ({ root, write, read, env }) => {
      write("event.json", typeof event === "string" ? event : JSON.stringify(event));
      write("bin/curl", `#!/bin/sh\nprintf ${http}\n`);
      write("bin/systemctl", `#!/bin/sh\necho "$*" >> "${root}/systemctl"\n`);
      if (df !== undefined) write("bin/df", `#!/bin/sh\necho "${df}"\n`);
      // This test can run inside of a check that GitHub started, so it stays away from the real ones.
      write("left/orchard-from-github-old/file", "");
      mkdirSync(join(root, "left/orchard-from-github-old/closed/inside"), { recursive: true });
      chmodSync(join(root, "left/orchard-from-github-old/closed"), 0);
      symlinkSync("/bin/bash", join(root, "bin/Runner.Worker"));
      // The runner goes on with such a step after the hook failed.
      const { signal, stdout } = spawnSync(join(root, "bin/Runner.Worker"), ["-c", `bash "$1"; echo "ended with $?"; echo ran > "$2"`, "worker", join(ROOT, "scripts/github/before-job.sh"), join(root, "ran")], {
        env: { ...env, LIGHT_MOST_USED: "100000", LIGHT_LEAST_FREE: "0", ...more, ORCHARD_REFUSE_AFTER: "0", ORCHARD_LEFT_IN: join(root, "left"), GITHUB_REPOSITORY: repository, GITHUB_EVENT_NAME: kind, GITHUB_EVENT_PATH: join(root, "event.json") }, encoding: "utf8",
      });
      assert.equal(read("ran"), code === 0 ? "ran\n" : "", stdout);
      assert.equal(signal, code === 0 ? null : "SIGKILL");
      assert.match(stdout, code === 0 ? /^Allowed: .*\nended with 0\n$/ : /^Refused: /);
      assert.equal(existsSync(join(root, "left/orchard-from-github-old")), code !== 0);
      if (code !== 0) chmodSync(join(root, "left/orchard-from-github-old/closed"), 0o700);
      assert.equal(read("systemctl"), stops ? "--user disable --now --no-block orchard-checks.service\n" : "");
    }));
  }

  const BRANCH = "a\"b'$(touch owned);`touch owned` & c | $HOME";
  /** Runs both steps in a copy with the scripts, where `check` stands for check.mjs. */
  const job = (check, { branch = BRANCH, cutAfter, args = [], body = "", flags = `--verbose --quick ${ORIGINS} --browser`, issues = true } = {}) => inside(async ({ root, write, read, env }) => {
    const repo = join(root, "repo"), git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd: repo, encoding: "utf8", env }).trim();
    mkdirSync(join(root, "home/.cache/orchard"), { recursive: true });
    mkdirSync(join(repo, "scripts/github"), { recursive: true });
    for (const name of ["first-wrong.mjs", "lane.mjs", "what-ran.mjs", "strict.mjs", "quick.mjs", "chance.mjs", "chance-issues.mjs", "repeat.mjs", "on-a-mac.mjs", "rust-files.mjs", "trunk.mjs", "github/checks.mjs"]) copyFileSync(join(ROOT, "scripts", name), join(repo, "scripts", name));
    git("init", "--quiet");
    git("add", ".");
    git("commit", "--quiet", "-m", "Begin");
    git("update-ref", `refs/remotes/${ORIGINS}`, "HEAD");
    const event = ofPull(branch);
    write("event.json", JSON.stringify({ ...event, pull_request: { ...event.pull_request, body } }));
    write("bin/gh", `#!/bin/sh\n{ printf '%s\\n' "$@"; echo "== the end"; } >> "${root}/said"\n`);
    write("bin/mise", `#!/bin/bash\ncase "$*" in *check.mjs*) shift 4; printf '%s\\n' "$*" "$GH_TOKEN$GITHUB_SHA$CI$RUNNER_TEMP" "$TMPDIR" > "${root}/asked"; . "${root}/check" ;; esac\n`);
    write("check", check);
    write("summary", "");
    mkdirSync(join(root, "temp"));
    const given = { ...env, SHA: git("rev-parse", "HEAD"), CI: "true", GH_TOKEN: "secret", GITHUB_SHA: "x", GITHUB_REPOSITORY: "a/b", GITHUB_SERVER_URL: "https://x", GITHUB_RUN_ID: "7",
      GITHUB_EVENT_PATH: join(root, "event.json"), GITHUB_STEP_SUMMARY: join(root, "summary"), RUNNER_TEMP: join(root, "temp") };
    const step = async (what, until) => {
      const child = spawn(process.execPath, ["scripts/github/checks.mjs", what, ...args], { cwd: repo, env: given, stdio: ["ignore", "pipe", "inherit"] });
      let said = "";
      child.stdout.on("data", part => said += part);
      const ends = new Promise(done => child.on("close", done));
      for (const end = performance.now() + 20_000; until && !read(until); await pause(20)) assert(performance.now() < end, said);
      if (until) child.kill("SIGINT");
      return { code: await ends, said };
    };
    const first = await step("run", cutAfter), second = await step("say");
    assert.equal(existsSync(join(repo, "owned")), false);
    const [ran, secrets, temporary = ""] = read("asked").split("\n");
    assert.deepEqual([ran, secrets], flags ? [flags, ""] : ["", undefined]);
    assert(!flags || temporary.includes("orchard-from-github-") && !existsSync(temporary), "What the check put into its own folder is gone");
    // It says the result once, and otherwise only reads the issues.
    const [status, ...others] = read("said").split("== the end\n").slice(0, -1);
    assert.deepEqual(others.map(one => one.split("\n").slice(0, 2)), issues ? [["api", "repos/{owner}/{repo}/issues?labels=chance&state=all&per_page=100"]] : []);
    return { first, second, status, summary: read("summary"), left: read("home/left") };
  });

  test("a check that passed says so at the commit", async () => {
    const { second, status, summary } = await job(`cat <<'END'\n${quick([GOOD])}\nEND`);
    assert.equal(second.code, 0, second.said);
    assert.match(status, /^api\nrepos\/a\/b\/statuses\/\w{40}\n[\s\S]*context=Linux\n-f\nstate=success\n-f\ndescription=Passed the quick check/);
    assert.match(summary, /The Mac's part/);
  });
  test("a check that failed says which test, and ends badly", async () => {
    const { first, second, status, summary } = await job(`cat <<'END'\n${quick([BAD]).replace("left is not right", "left is not right\n::error::x")}\nEND\nmkdir -p "$TMPDIR/closed/inside"; chmod 0 "$TMPDIR/closed"; exit 1`);
    assert.deepEqual([first.code, second.code], [0, 1]);
    assert.match(status, /state=failure\n-f\ndescription=Failed: Rust: the tests\n/);
    assert.match(summary, /failed: one::breaks/);
    // The runner takes no order from a test.
    assert.match(second.said, /^::stop-commands::(\S+)\n[\s\S]*\n::error::x\n[\s\S]*\n::\1::\n$/);
  });
  test("the guards of a strict change say how they ended in a status of their own", async () => {
    const said = runs => `cat <<'END'\n${report([GOOD], { runs })}\nEND`, guards = { args: ["guards"], body: "Strict: data", flags: `--verbose --guards data ${ORIGINS} --browser`, issues: false };
    const good = await job(said("the guards of data"), guards);
    assert.equal(good.second.code, 0, good.second.said);
    assert.match(good.status, /context=Safety\n-f\nstate=success\n-f\ndescription=Passed the guards of data: 12 tests/);
    // One that says something else ran is no result of these.
    const other = await job(said("the quick check"), guards);
    assert.equal(other.second.code, 1);
    assert.match(other.status, /context=Safety\n-f\nstate=failure\n/);
  });
  test("a change that asks for no guards runs none, and nobody says that none were needed", async () => {
    const { first, second, status } = await job("exit 1", { args: ["guards"], body: "Strict: no", flags: "", issues: false });
    assert.deepEqual([first.code, second.code, status], [0, 0, undefined]);
    assert.match(second.said, /asks for the guards of an area/);
  });
  test("guards that somebody cut have no result", async () => {
    const { second, status } = await job("echo $$ > \"$HOME/../runs\"; sleep 97", { cutAfter: "runs", args: ["guards"], body: "Strict: data", flags: `--verbose --guards data ${ORIGINS} --browser`, issues: false });
    assert.equal(second.code, 1);
    assert.match(status, /context=Safety\n-f\nstate=error\n-f\ndescription=No result: it was stopped or cut/);
  });
  test("a check that a newer one of its branch replaced has no result, also if it says that it passed", async () => {
    const { second, status } = await job(`cat <<'END'\n${quick([GOOD])}\nEND\necho '{"own":"another","commit":"${"2".repeat(40)}"}' > "$(ls $HOME/.cache/orchard/lane/branch-*.json)"; sleep 30`);
    assert.equal(second.code, 1);
    assert.match(status, /state=error\n-f\ndescription=No result: a newer check/);
  });
  test("a check that GitHub stops has no result, and leaves nothing that runs", async () => {
    const { second, status, left } = await job(`cat <<'END'\n${quick([GOOD])}\nEND\nsleep 97 & echo $! > "$HOME/left"; echo $$ > "$HOME/../runs"; wait`, { cutAfter: "runs" });
    assert.equal(second.code, 1);
    assert.match(status, /state=error\n-f\ndescription=No result: it was stopped or cut before its end\n/);
    assert(!existsSync(`/proc/${left.trim()}`), left);
  });
});
