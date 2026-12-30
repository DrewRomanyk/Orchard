// Guards rights: which result a commit gets at GitHub
// node --test scripts/github/checks.test.mjs
// What GitHub starts on the owner's computer, with stand-ins for GitHub, mise and systemctl. The lane is the real one, in a home of its own.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { coveredBy, hasRepeated, read, testsIn } from "../what-ran.mjs";
import { ORIGINS, TRUNK } from "../trunk.mjs";
import { choose, judge, soFar } from "./checks.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PRIVATE = { repository: { full_name: "Zulbi-Labs/Orchard", private: true } };
const ofPull = (ref, full_name = "Zulbi-Labs/Orchard") => ({ ...PRIVATE, pull_request: { head: { ref, repo: { full_name } } } });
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

test("while a check runs, the status says what it said last on its way", () => inside(async ({ root, write, read, env }) => {
  assert.equal(soFar("a\nSo far: x failed. The rest still runs.\nb\nSo far: y\n"), "So far: y");
  assert.equal(soFar(`So far: ${"x".repeat(500)}`).length, 140);
  assert.equal(soFar("a\n"), "");
  const repo = join(root, "repo"), git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd: repo, encoding: "utf8" }).trim();
  scriptsTo(join(root, "repo"));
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
  git("update-ref", ORIGINS, "HEAD");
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
    write("temp/outcome.json", JSON.stringify({ commit: sha, state: "failure", title: "Failed: x", text: "Why", ...outcome }));
    write("said", "");
    write("summary", "");
    write("bin/gh", `#!/bin/sh\nprintf '%s\\n' "$@" >> "${root}/said"\ncase "$2" in *issues*) ${issues} ;; esac\n`);
    const { status, stdout } = spawnSync(process.execPath, ["scripts/github/checks.mjs", "say"], { cwd: ROOT, encoding: "utf8", env: { ...env, SHA: sha, GITHUB_REPOSITORY: "a/b", GITHUB_SERVER_URL: "https://x", GITHUB_RUN_ID: "7", GITHUB_STEP_SUMMARY: join(root, "summary"), RUNNER_TEMP: join(root, "temp") } });
    return { status, stdout, asked: read("said") };
  };
  const late = [{ number: 5, state: "open", html_url: "x", body: `x\n\n<!-- chance ${JSON.stringify({ key: "a › b", commits: ["1"], until: "2026-01-01T00:00:00Z" })} -->` }, { number: 6, state: "closed", html_url: "y", body: null }];
  write("issues.json", late.map(one => JSON.stringify(one)).join("\n"));
  const one = say({ again, tests: ["passed  Web  it is"] }, `cat "${root}/issues.json"`);
  assert.match(one.stdout, /^Test: passed {2}Web {2}it is\n::[\w-]+::$/m, "for names.mjs, and before the runner listens again");
  assert.equal(one.status, 1);
  assert.match(one.asked, /repos\/a\/b\/check-runs\n[^]*name=Failed by chance\n-f\nhead_sha=\w{40}\n-f\nconclusion=neutral\n[^]*<!-- again \[.*it --\\u003e breaks.*\] -->\n/);
  assert.doesNotMatch(one.asked, /PATCH|labels\[\]/, "it only reads the issues");
  assert.match(one.stdout, /Failed by chance, and nobody repaired it in time:\n {2}#5 a › b, since 2026-01-01/);
  const two = say({}, "exit 1");
  assert.doesNotMatch(two.asked, /check-runs/);
  assert.match(two.stdout, /Nobody could read which tests failed by chance/);
}));

test("next gets the whole and a pull request the quick check, with all of an area that its text names", () => {
  assert.deepEqual(choose(PRIVATE), { branch: TRUNK, runs: "the whole", flags: ["--browser"], leaves: true });
  const saying = (body) => ({ ...PRIVATE, pull_request: { ...ofPull("x").pull_request, body } });
  assert.deepEqual(choose(saying("Why\r\n\r\nStrict: rights, data\r\n")).flags, ["--quick", ORIGINS, "--browser", "--strict", "data,rights"]);
  assert.deepEqual(choose(saying("Strict: $(id)")).flags.at(-1), "data,rights,start", "never a word of the text itself");
  assert.equal(choose(saying("Strict: no")).flags.length, 3);
  for (const name of ["web/new", "train/$(id)", "train/one --whole", "train/--whole", "a\ntrain/one"]) {
    assert.deepEqual(choose(ofPull(name)), { branch: name, runs: "the quick check", flags: ["--quick", ORIGINS, "--browser"] });
  }
  for (const [ref, is] of [["next", "refs/remotes/origin/next"], ["main", "refs/remotes/origin/main"], ["--whole", ORIGINS], [undefined, ORIGINS]]) assert.equal(choose({ ...PRIVATE, pull_request: { ...ofPull("x").pull_request, base: { ref } } }).flags[1], is);
});

test("only trunk.mjs says what every change merges into, and the workflow begins for that one", () => {
  const text = readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8");
  // `next` was the one of the repository before this.
  assert.deepEqual(/^ {2}pull_request:\n {4}branches: \[(.+)\]$/m.exec(text)[1].split(", "), ["next", TRUNK]);
  assert.match(text, new RegExp(`^ {4}if: .* github\\.ref == 'refs/heads/${TRUNK}'$`, "m"), "what begins at night or by hand");
  assert(text.includes(` +refs/heads/${TRUNK}:${ORIGINS} `));
  const others = execFileSync("git", ["ls-files", "scripts/*.mjs"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(file => file && existsSync(join(ROOT, file)) && !/\.test\.mjs$|\/trunk\.mjs$/.test(file));
  assert(others.length > 20);
  assert.deepEqual(others.filter(file => /origin\/(next|main)\b|heads\/(next|main)\b/.test(readFileSync(join(ROOT, file), "utf8").replaceAll(/^\s*\/\/.*$/gm, ""))), []);
});

test("the workflow fetches the trunk where next is there, and where it is gone", () => inside(({ root, env }) => {
  const line = /^ +(git .* fetch .*) "\$SHA"$/m.exec(readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8"))[1], git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd, encoding: "utf8", env }).trim();
  for (const branches of [[TRUNK], [TRUNK, "next"]]) {
    const [from, copy] = ["from", "copy"].map(name => join(root, `${name}-${branches.length}`));
    git(root, "init", "--quiet", "-b", TRUNK, from);
    git(from, "commit", "--quiet", "--allow-empty", "-m", "Begin");
    if (branches.length > 1) git(from, "branch", "next");
    git(root, "init", "--quiet", copy);
    git(copy, "remote", "add", "origin", from);
    const { status, stderr } = spawnSync("bash", ["-c", line], { cwd: copy, env, encoding: "utf8" });
    assert.equal(status, 0, stderr);
    assert.deepEqual(git(copy, "for-each-ref", "--format=%(refname)").split("\n"), branches.map(name => `refs/remotes/origin/${name}`));
  }
}));

test("a whole run that somebody asks for plays only what trunk itself was at", () => inside(({ root, env }) => {
  const line = /^ +(\[ "\$GITHUB_EVENT_NAME" = pull_request \] \|\| .+)$/m.exec(readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8"))[1], repo = join(root, "repo"), git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { encoding: "utf8", env }).trim();
  execFileSync("git", ["init", "--quiet", "-b", "branch", repo], { env });
  const commit = text => (git("commit", "--quiet", "--allow-empty", "-m", text), git("rev-parse", "HEAD")), first = commit("Begin"), part = commit("Part");
  git("checkout", "--quiet", "-B", TRUNK, first);
  git("merge", "--quiet", "--no-ff", "-m", "Merge", part);
  git("update-ref", ORIGINS, "HEAD");
  const merge = git("rev-parse", "HEAD"), later = commit("Not pushed");
  const does = (SHA, GITHUB_EVENT_NAME = "workflow_dispatch") => spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", line], { cwd: repo, env: { ...env, SHA, GITHUB_EVENT_NAME } }).status;
  assert.deepEqual([first, merge, part, later, "0".repeat(40)].map(at => does(at)), [0, 0, 1, 1, 1]);
  assert.deepEqual([does(merge, "schedule"), does(part, "schedule"), does(part, "pull_request")], [0, 1, 0]);
}));

test("the workflow has the least rights and puts nothing from outside into a command", () => {
  const text = readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8").replaceAll(/^ *#.*$/gm, "");
  assert.deepEqual(/^permissions:\n((?: .+\n)+)/m.exec(text)[1].trim().split(/\n */), ["contents: read", "statuses: write", "checks: write", "issues: read"]);
  assert.equal(text.match(/permissions:/g).length, 1);
  assert.doesNotMatch(text, /pull_request_target|workflow_run|issue_comment|secrets|\buses:|self-hosted/);
  assert.deepEqual([...text.matchAll(/^ {2}(\w+):$/gm)].map(([, name]) => name), ["schedule", "workflow_dispatch", "pull_request", "check"]);
  assert.deepEqual([...text.matchAll(/runs-on: (.+)/g)].map(([, name]) => name), ["${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository && 'ubuntu-latest' || github.event_name != 'pull_request' && 'orchard-whole' || 'orchard-quick' }}"]);
  // Every `run`, in one line or in a block.
  const commands = [...text.matchAll(/^( *)(?:- )?run: (?:\|\n((?:\1 {2,}.*\n)+)|(.+)\n)/gm)].map(([, , block, line]) => block ?? line);
  assert.equal(commands.length, text.match(/\brun: /g).length);
  for (const one of commands) assert.doesNotMatch(one, /\$\{\{/);
  // The variables that a step gets have only what GitHub makes itself, one of four words, or the commit that somebody asks for, which each step reads as one or ends.
  const given = [...text.matchAll(/^ +([A-Z_]+): (.+)$/gm)].map(([, name, value]) => `${name} ${value}`);
  assert.deepEqual([...new Set(given)], ["SHA ${{ github.event.pull_request.head.sha || inputs.commit || github.sha }}",
    "KIND ${{ github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name != github.repository && 'fork' || github.event.action == 'labeled' && github.event.label.name != 'check' && 'nothing' || github.event.pull_request.draft && !contains(github.event.pull_request.labels.*.name, 'check') && 'draft' || 'check' }}", "GH_TOKEN ${{ github.token }}"]);
  // GitHub and gh count a job that was skipped as good, so it may happen for one reason only. parts.test.mjs has both sides of it.
  assert.deepEqual([...text.matchAll(/^ {4}if: (.+)$/gm)].map(([, one]) => one), [`github.event_name == 'pull_request' && github.event.repository.private || github.event_name != 'pull_request' && github.ref == 'refs/heads/${TRUNK}'`]);
});

test("each push of a pull request and the label get one check, and nothing else gets or stops one", () => {
  const text = readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8");
  assert.match(text, /^ {4}types: \[opened, reopened, synchronize, labeled\]$/m, "a draft that is ready starts no empty job before each merge");
  // Of what GitHub's expressions can do, these use only what JavaScript means by it too.
  const [group, name, kind, runsOn] = [/^ {2}group: \$\{\{ (.+) \}\}$/m, /^ {4}name: \$\{\{ (.+) \}\}$/m, /^ {6}KIND: \$\{\{ (.+) \}\}$/m, /^ {4}runs-on: \$\{\{ (.+) \}\}$/m].map(one => {
    const expression = one.exec(text)[1].replaceAll("github.event.pull_request.labels.*.name", "labels").replaceAll(/(?<=[a-z_])\.(?=[a-z])/g, "?.");
    return new Function("github", "labels", "contains", `return ${expression}`);
  });
  for (const [action, { draft = false, labels = [], label }, is, says] of [
    ["opened", {}, "check", "Check"], ["synchronize", {}, "check", "Check"], ["labeled", { label: "check", labels: ["check"] }, "check", "Check"],
    ["opened", { draft: true }, "draft", "Not checked, because it is a draft"], ["synchronize", { draft: true, labels: ["other"] }, "draft", "Not checked, because it is a draft"],
    ["labeled", { draft: true, label: "check", labels: ["check"] }, "check", "Check"], ["synchronize", { draft: true, labels: ["check"] }, "check", "Check"],
    ["labeled", { label: "other", labels: ["other", "check"] }, "nothing", "Nothing new to check"], ["labeled", { draft: true, label: "other", labels: ["other"] }, "nothing", "Nothing new to check"],
  ]) {
    const from = full_name => ({ event_name: "pull_request", repository: "a/b", run_id: "own", event: { action, number: 7, ...(label && { label: { name: label } }), pull_request: { draft, head: { repo: full_name && { full_name } } } } });
    const github = from("a/b");
    const given = [github, labels, (all, one) => all.includes(one)], why = `${action} ${labels} ${draft}`;
    assert.equal(kind(...given), is, why);
    assert.equal(name(...given), says, why);
    assert.equal(group(...given), is === "nothing" ? "own" : 7, why);
    assert.equal(runsOn(...given), "orchard-quick", why);
    // A fork that is gone has no repository.
    for (const fork of ["c/b", null]) assert.deepEqual([runsOn, name, kind].map(one => one(from(fork), ...given.slice(1))), ["ubuntu-latest", "Not checked, because it comes from a fork", "fork"], why);
  }
  // The whole of trunk begins at night and by hand. None stops or replaces another, also if two are asked for at once.
  const cancels = new Function("github", `return ${/^ {2}cancel-in-progress: \$\{\{ (.+) \}\}$/m.exec(text)[1]}`);
  for (const event_name of ["schedule", "workflow_dispatch"]) {
    const whole = [{ event_name, repository: "a/b", ref_name: TRUNK, run_id: "own", event: {} }, [], () => false];
    assert.deepEqual([group(...whole), name(...whole), kind(...whole), runsOn(...whole), cancels(...whole)], ["own", "Check", "check", "orchard-whole", false], event_name);
  }
  assert.equal(cancels({ event_name: "pull_request" }), true);
  assert.match(text, /^ {2}schedule:\n {4}- cron: "\d+ \d+ \* \* \*"\n(?! {4}- )/m, "once a night");
});

test("a job that has nothing to check says so, and fails if it cannot tell", { skip: process.platform !== "linux" && "The runner is on Linux" }, () => inside(({ root, write, read, env }) => {
  const text = readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8");
  const [, block] = /name: Say what happens\n[\s\S]*?run: \|\n((?: {10}.*\n)+)/.exec(text);
  write("step.sh", block);
  for (const [kind, there, code, said] of [
    ["check", "", 0, /state=pending\n-f\ndescription=The check runs/], ["draft", "", 0, /state=pending\n-f\ndescription=Not checked, because it is a draft/],
    ["nothing", "0", 0, /state=pending\n-f\ndescription=Not checked\./], ["nothing", "1", 0, /^$/], ["nothing", undefined, 1, /^$/], ["fork", "", 1, /^$/],
  ]) {
    write("said", "");
    write("bin/gh", `#!/bin/sh\ncase "$2" in */status) ${there === undefined ? "exit 1" : `echo ${there}`} ;; *) printf '%s\\n' "$@" > "${root}/said" ;; esac\n`);
    // As GitHub starts it.
    const { status } = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", join(root, "step.sh")], { env: { ...env, KIND: kind, SHA: "a".repeat(40), GITHUB_REPOSITORY: "a/b" } });
    assert.equal(status, code, `${kind} ${there}`);
    assert.match(read("said"), said);
  }
  // Whoever asks by hand writes the commit, and it becomes a part of what this asks GitHub.
  for (const SHA of ["", "a", `${"a".repeat(40)}/../x`, `${"a".repeat(40)}\nx`, "A".repeat(40)]) {
    write("said", "");
    assert.equal(spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", join(root, "step.sh")], { env: { ...env, KIND: "check", SHA, GITHUB_REPOSITORY: "a/b" } }).status, 1, JSON.stringify(SHA));
    assert.equal(read("said"), "", JSON.stringify(SHA));
  }
  const last = /name: Result\n[\s\S]*?run: \|\n((?: {10}.*\n)+)/.exec(text)[1];
  assert.match(last, /^ {10}\[\[ \$SHA =~ \^\[0-9a-f\]\{40\}\$ \]\] \|\| exit 1\n/, "also where the first step ended");
}));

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
  const log = its => report([["pass", "Web: build the page", ""], ...Object.entries({ ...SAY, ...its }).map(([name, said]) => [/# fail 1|1 failed|FAILED/.test(said) ? "FAIL" : "pass", name, said])], { runs: "the whole" });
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
  // A step can fail after its last test, and then no line of a test says so.
  assert.deepEqual(testsIn(log()).filter(one => one.startsWith("FAIL")), []);
  assert.deepEqual(testsIn(log({ Web: `${SAY.Web}\nit FAILED at its end` })).filter(one => one.includes("  Web  ") || one.endsWith("  Web")), ["FAIL  Web", "passed  Web  it says: yes", "skipped  Web  it waits"]);
  assert.deepEqual(testsIn(log({ Contracts: "...\nRan 3 tests in 1.000s\n\nOK", Web: SAY.Web.replace("passed it says: yes\n", "") })).filter(one => / of /.test(one)), ["0 of 3 named  Contracts", "1 of 2 named  Web"]);
});

test("two whole runs of a commit are compared by name, and one that names nothing is no equal", () => inside(({ root, write, read, env }) => {
  scriptsTo(join(root, "repo"));
  const sha = "a".repeat(40), log = tests => ["##[group]Run", "\x1b[36;1mnode\x1b[0m", ...tests, "::x::"].map(line => `2026-12-29T00:00:00.0000000Z ${line}\r`).join("\n");
  const compare = (...logs) => {
    write("statuses", JSON.stringify(["Linux", "Linux at GitHub"].slice(0, logs.length).flatMap((context, at) => [{ context, state: "pending", target_url: null }, { context, state: "success", description: "Passed the whole", target_url: `https://github.com/a/b/actions/runs/${at + 1}` }])));
    logs.forEach((tests, at) => write(`log${at + 1}`, log(tests)));
    write("bin/gh", `#!/bin/sh\ncase "$2" in *statuses*) cat "${root}/statuses" ;; */runs/1/jobs*) echo '{"jobs":[{"id":1,"name":"Check","head_sha":"${sha}"}]}' ;; */runs/2/jobs*) echo '{"jobs":[{"id":7,"name":"Plan"},{"id":2,"name":"Result","head_sha":"${sha}"}]}' ;; */jobs/*/logs) if [ "$3" != --allow-escape-sequences ]; then echo "it has colours; pass --allow-escape-sequences" >&2; exit 1; fi; id=\${2%/logs}; cat "${root}/log\${id##*/}" ;; esac\n`);
    return spawnSync(process.execPath, [join(root, "repo/scripts/github/names.mjs"), sha], { env, encoding: "utf8" });
  };
  const same = compare(["Test: passed  Web  one", "Test: pass  Format"], ["Test: passed  Web  one", "Test: pass  Format"]);
  assert.deepEqual([same.status, same.stdout.match(/^Only in .+$/gm)], [0, ['Only in "Linux": 0', 'Only in "Linux at GitHub": 0']], same.stderr);
  assert.equal(read("repo/target/names/aaaaaaaaa-Linux-at-GitHub.txt"), "passed  Web  one\npass  Format\n");
  const other = compare(["Test: passed  Web  one"], ["Test: skipped  Web  one"]);
  assert.equal(other.status, 1);
  assert.match(other.stdout, /^Only in "Linux": 1\n {2}passed {2}Web {2}one\n\nOnly in "Linux at GitHub": 1\n {2}skipped {2}Web {2}one$/m);
  assert.equal(compare(["Test: 1 of 2 named  Web"], ["Test: 1 of 2 named  Web"]).status, 1);
  const service = "Rust: Orchard as a service  as-a-service a_stop", its = compare(["Test: pass  Format"], ["Test: pass  Format", `Test: passed  ${service}`]);
  assert.deepEqual([its.status, its.stdout.match(/^(Only in|\d+ of) .+$/gm)], [0, ['Only in "Linux": 0', '1 of "Rust: Orchard as a service", which no other computer plays, do not count here.', 'Only in "Linux at GitHub": 0']]);
  assert.equal(compare(["Test: pass  Format", `Test: passed  ${service}`], ["Test: pass  Format"]).status, 1, "the owner's computer does not play them");
  const twice = compare(["Test: passed  Web  one"], ["Test: passed  Web  one", "Test: passed  Web  one"]);
  assert.deepEqual([twice.status, twice.stdout.match(/^Only in .+$/gm)], [1, ['Only in "Linux": 0', 'Only in "Linux at GitHub": 1']], "a name that ran twice in one of them");
  assert.match(compare(["Test: passed  Web  one"], ["ok"]).stderr, /names no test/);
  assert.match(compare(["Test: passed  Web  one"]).stderr, /"Linux at GitHub" has no result/);
}));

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
  assert.match(read("config"), /^abc --unattended --url https:\/\/github\.com\/Zulbi-Labs\/Orchard --name second --no-default-labels --labels orchard-quick /);
  assert.equal(read("gh"), "");
  assert.match(read("systemctl"), /restart orchard-checks/);
  // Where a list says who may start something, a new version can come although everybody can read the repository.
  write("home/.local/share/orchard-checks/may-start", "7 Owner\n");
  assert.equal(install("200", "abc\n", "--token-from-input").status, 0);
  const folder = join(root, "home/.local/share/orchard-checks"), there = "home/.local/share/orchard-checks/before-job.sh";
  assert.equal(read(there), readFileSync(join(ROOT, "scripts/github/before-job.sh"), "utf8"));
  assert.deepEqual([statSync(join(root, there)).mode & 0o777, existsSync(join(folder, "before-job.sh.new"))], [0o755, false]);
}));

test("only people whom GitHub knows come onto the list of who may start something, and without a name nobody is on it", () => inside(({ root, write, read, env }) => {
  const folder = "home/.local/share/orchard-checks", list = `${folder}/may-start`;
  write("bin/curl", `#!/bin/sh\nfor last; do :; done\ncase $last in */owner) echo '{"id":7,"login":"Owner","type":"User"}' ;; */second) echo '{"id":8,"login":"second","type":"User"}' ;; */all) echo '{"id":9,"login":"all","type":"Organization"}' ;; *) exit 22 ;; esac\n`);
  const run = (...more) => spawnSync("bash", [join(ROOT, "scripts/github/runner.sh"), ...more], { env, encoding: "utf8" }).status;
  assert.equal(run("let", "owner"), 0);
  assert.equal(read(list), "7 Owner\n");
  write(`${folder}/refused`, "");
  for (const names of [["owner", "nobody"], ["all"], ["../x"], ["second", ""]]) {
    assert.notEqual(run("let", ...names), 0, names.join());
    assert.deepEqual([read(list), existsSync(join(root, folder, "refused"))], ["7 Owner\n", true], "All stays as it was");
  }
  assert.equal(run("let", "owner", "second"), 0);
  assert.deepEqual([read(list), existsSync(join(root, folder, "refused"))], ["7 Owner\n8 second\n", false]);
  assert.equal(run("let"), 0);
  assert.equal(existsSync(join(root, list)), false);
}));

test("what installs a runner and what looks before each job name the same repository", () => {
  const named = (file, name) => new RegExp(`^${name}=(.+)$`, "m").exec(readFileSync(join(ROOT, "scripts/github", file), "utf8"))[1];
  assert.equal(named("before-job.sh", "allowed"), named("runner.sh", "repository"));
});

test("before-job.sh runs a push of the branch that every change merges into", () => {
  assert.equal(/^trunk=(.+)$/m.exec(readFileSync(join(ROOT, "scripts/github/before-job.sh"), "utf8"))[1], TRUNK);
});

test("one computer checks the trunk, and it has that label before the other one loses it", () => inside(({ root, write, read, env }) => {
  write("bin/gh", `#!/bin/sh\necho "$*" >> "${root}/gh"\ncase "$*" in *per_page*) printf '7 athena\\n9 server\\n' ;; *runners/7/labels\\ --jq*) printf 'orchard-quick\\norchard-whole\\n' ;; esac\n`);
  const whole = (...more) => spawnSync("bash", [join(ROOT, "scripts/github/runner.sh"), "whole", ...more], { env, encoding: "utf8" });
  for (const more of [[], ["elsewhere"]]) {
    const { status, stderr } = whole(...more);
    assert.deepEqual([status, stderr], [2, "Name the computer that shall check main, one of these:\nathena\nserver\n"]);
  }
  assert.doesNotMatch(read("gh"), /-X/);
  assert.equal(whole("server").status, 0);
  assert.deepEqual(read("gh").split("\n").filter(line => line.includes("-X")), ["api -X POST repos/Zulbi-Labs/Orchard/actions/runners/9/labels --silent -f labels[]=orchard-whole", "api -X DELETE repos/Zulbi-Labs/Orchard/actions/runners/7/labels/orchard-whole --silent"]);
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
    ...["schedule", "workflow_dispatch"].flatMap(kind => [{ name: `a whole run by "${kind}"`, code: 0, http: "404", kind, more: { GITHUB_REF: `refs/heads/${TRUNK}` } }, { name: `a whole run by "${kind}" of a branch`, code: 1, http: "404", kind, more: { GITHUB_REF: "refs/heads/x" } }]),
    { name: "an event that nobody can read", code: 1, http: "404", event: "{" },
    { name: "a full disk", code: 1, http: "404", more: { LIGHT_LEAST_FREE: "1000000" } },
    { name: "a disk that says nothing", code: 1, http: "404", df: "" },
    { name: "a used disk", code: 1, http: "404", more: { LIGHT_MOST_USED: "0" } },
  ];
  // With the list of who may start something. These are what GitHub sends for a repository that everybody can read.
  const LIST = "7 Owner\n8 second-one\n", OPEN = { id: 1, full_name: "Zulbi-Labs/Orchard", private: false }, OWNER = { id: 7, login: "Owner" }, STRANGER = { id: 9, login: "stranger" };
  const pushed = { repository: OPEN, sender: OWNER, ref: `refs/heads/${TRUNK}`, deleted: false };
  const asked = (more = {}, repo = OPEN) => ({ repository: OPEN, sender: OWNER, pull_request: { head: { ref: "x", repo } }, ...more });
  const by = ({ id, login }, again = login) => ({ GITHUB_ACTOR_ID: `${id}`, GITHUB_ACTOR: login, GITHUB_TRIGGERING_ACTOR: again });
  // What begins at night names no sender. The runner says which branch it is of, and by hand the event says it too.
  const night = { schedule: "23 10 * * *", repository: OPEN }, hand = { inputs: {}, ref: `refs/heads/${TRUNK}`, repository: OPEN, sender: OWNER }, ON_TRUNK = { GITHUB_REF: `refs/heads/${TRUNK}` };
  const FORK = { id: 2, full_name: "stranger/Orchard", private: false }, pull = { kind: "pull_request" };
  for (const one of [
    { name: "a push of the trunk by the owner", code: 0, event: pushed },
    { name: "a branch of the owner", code: 0, ...pull, event: asked() },
    { name: "a branch of somebody else on the list, written in other letters", code: 0, ...pull, event: asked({ sender: { id: 8, login: "Second-One" } }), more: by({ id: 8, login: "SECOND-one" }) },
    { name: "a rerun by somebody else on the list", code: 0, ...pull, event: asked(), more: by(OWNER, "second-one") },
    { name: "a fork", ...pull, event: asked({ sender: STRANGER }, FORK), more: by(STRANGER) },
    { name: "a fork that the owner gave a label", ...pull, event: asked({}, FORK) },
    { name: "a fork that calls itself as this repository", ...pull, event: asked({}, { ...FORK, full_name: OPEN.full_name }) },
    { name: "a fork with the number of this repository", ...pull, event: asked({}, { ...FORK, id: 1 }) },
    { name: "a fork that is gone", ...pull, event: asked({}, null) },
    { name: "a branch here by somebody who is not on the list", ...pull, event: asked({ sender: STRANGER }), more: by(STRANGER) },
    { name: "a branch here where only the sender is on the list", ...pull, event: asked(), more: by(STRANGER, "Owner") },
    { name: "a branch here where only the sender is not on the list", ...pull, event: asked({ sender: STRANGER }) },
    { name: "a rerun by somebody who is not on the list", ...pull, event: asked(), more: by(OWNER, "stranger") },
    { name: "a rerun by nobody knows whom", ...pull, event: asked(), more: { GITHUB_TRIGGERING_ACTOR: undefined } },
    { name: "a rerun by a number of the list", ...pull, event: asked(), more: by(OWNER, "7") },
    { name: "somebody who took the name of the owner", ...pull, event: asked({ sender: { id: 9, login: "Owner" } }), more: by({ id: 9, login: "Owner" }) },
    { name: "a push of another branch, which a changed workflow can ask for", event: { ...pushed, ref: "refs/heads/x" } },
    { name: "a push of a tag with the name of the trunk", event: { ...pushed, ref: `refs/tags/${TRUNK}` } },
    { name: "the end of the trunk", event: { ...pushed, deleted: true } },
    { name: "a push of the trunk by somebody who is not on the list", event: { ...pushed, sender: STRANGER }, more: by(STRANGER) },
    { name: "the whole at night", code: 0, kind: "schedule", event: night, more: ON_TRUNK },
    { name: "the whole at night, with a sender", code: 0, kind: "schedule", event: { ...night, sender: OWNER }, more: ON_TRUNK },
    { name: "the whole that the owner asks for", code: 0, kind: "workflow_dispatch", event: hand, more: ON_TRUNK },
    { name: "the whole at night of a branch", kind: "schedule", event: night, more: { GITHUB_REF: "refs/heads/x" } },
    { name: "the whole at night of nobody knows what", kind: "schedule", event: night },
    { name: "the whole at night after somebody who is not on the list", kind: "schedule", event: night, more: { ...ON_TRUNK, ...by(STRANGER) } },
    { name: "the whole at night, started again by somebody who is not on the list", kind: "schedule", event: night, more: { ...ON_TRUNK, ...by(OWNER, "stranger") } },
    { name: "the whole at night with a sender who is not on the list", kind: "schedule", event: { ...night, sender: STRANGER }, more: ON_TRUNK },
    { name: "the whole at night of another repository", kind: "schedule", event: { ...night, repository: { ...OPEN, full_name: "stranger/Orchard" } }, more: ON_TRUNK },
    { name: "the whole by hand from a branch", kind: "workflow_dispatch", event: { ...hand, ref: "refs/heads/x" }, more: { GITHUB_REF: "refs/heads/x" } },
    { name: "the whole by hand from a branch, which the event says alone", kind: "workflow_dispatch", event: { ...hand, ref: "refs/heads/x" }, more: ON_TRUNK },
    { name: "the whole by hand from a tag with the name of the trunk", kind: "workflow_dispatch", event: { ...hand, ref: `refs/tags/${TRUNK}` }, more: { GITHUB_REF: `refs/tags/${TRUNK}` } },
    { name: "the whole by hand, by somebody who is not on the list", kind: "workflow_dispatch", event: { ...hand, sender: STRANGER }, more: { ...ON_TRUNK, ...by(STRANGER) } },
    { name: "the whole by hand, by nobody knows whom", kind: "workflow_dispatch", event: { ...hand, sender: undefined }, more: ON_TRUNK },
    { name: "a push without a sender", event: { ...pushed, sender: undefined }, more: ON_TRUNK },
    ...["workflow_run", "pull_request_target", "issue_comment", "workflow_dispatch", "schedule", "repository_dispatch", ""].map(kind => ({ name: `the event "${kind}" of the owner`, kind, event: { ...pushed, ...asked() } })),
    { name: "a pull request that is called a push", event: asked() },
    { name: "a push that is called a pull request", ...pull, event: pushed },
    { name: "another repository in the event", event: { ...pushed, repository: { ...OPEN, full_name: "stranger/Orchard" } } },
    { name: "an event without a number of the repository", ...pull, event: asked({ repository: { ...OPEN, id: undefined } }, { ...OPEN, id: undefined }) },
    { name: "an event that nobody can read", event: "{" },
    { name: "an empty event", event: "" },
    { name: "two events", event: `${JSON.stringify(pushed)}\n${JSON.stringify(pushed)}` },
    { name: "an empty list", event: pushed, list: "\n" },
    { name: "a list with a name alone", event: pushed, list: `${LIST}Owner\n` },
    { name: "a list that nobody can read", event: pushed, list: null },
  ]) {
    const { list = LIST, more } = one, isPull = one.kind === "pull_request";
    // While the repository is private a pull request is allowed or refused for what it is. That is no reason to stop, and nothing is counted.
    if (isPull) cases.push({ ...one, code: one.code ?? 1, list, more: { ...by(OWNER), ...more }, http: "404", name: `${one.name}, in a private repository with a list,`, event: { ...one.event, repository: { ...one.event.repository, private: true } } });
    // Once it is public none is allowed, whoever it is of.
    const code = isPull ? 1 : one.code ?? 1, given = { ...one, code, list, more: { ...by(OWNER), ...more } };
    // What the event says is enough here, so an answer of GitHub is never needed.
    cases.push({ ...given, http: "000", name: `${one.name}, with a list,`, counts: code !== 0 });
    if (code !== 0) cases.push({ ...given, http: "000", name: `${one.name}, with a list, and it is the second time,`, before: true, counts: true, stops: true });
  }
  cases.push(
    // It waited while the repository was opened, or somebody starts it again.
    ...[["200", "is public by now"], ["429", "is private or not, which nobody can tell"], ["000", "does not answer"]].map(([http, what]) => (
      { name: `a pull request of the owner from before the opening, where the repository ${what}, with a list,`, code: 1, http, ...pull, list: LIST, event: asked({ repository: { ...OPEN, private: true } }), more: by(OWNER) })),
    { name: "a pull request where nobody knows whether the repository is public, with a list,", code: 1, http: "404", ...pull, list: LIST, event: asked({ repository: { ...OPEN, private: undefined } }), more: by(OWNER), counts: true },
    { name: "the owner after one refusal, with a list,", code: 0, http: "000", list: LIST, event: pushed, more: by(OWNER), before: true, counts: true },
    { name: "a full disk, with a list,", code: 1, http: "000", list: LIST, event: pushed, more: { ...by(OWNER), LIGHT_LEAST_FREE: "1000000" } },
    { name: "a fork where nobody can count it, with a list,", code: 1, http: "000", ...pull, list: LIST, event: asked({}, FORK), more: by(OWNER), isClosed: true, stops: true },
    { name: "a fork the second time where the runner cannot be stopped, with a list,", code: 1, http: "000", ...pull, list: LIST, event: asked({}, FORK), more: by(OWNER), before: true, counts: true, stops: true, fails: true },
    { name: "a fork where the worker has a new name, with a list,", code: 1, http: "000", ...pull, list: LIST, event: asked({}, FORK), more: by(OWNER), counts: true, worker: "Worker (new) 2" },
    { name: "a fork where no more file can be opened, with a list,", code: 1, http: "000", ...pull, list: LIST, event: asked({}, FORK), more: by(OWNER), counts: true, files: 4 },
    { name: "a public repository where the runner cannot be stopped", code: 1, http: "200", stops: true, fails: true },
    { name: "a public repository that a list allows, once that list is gone,", code: 1, http: "200", event: pushed, more: by(OWNER), stops: true },
  );
  for (const { name, code, http, event = PRIVATE, kind = "push", repository = "Zulbi-Labs/Orchard", stops = false, more, df, list, before, counts = false, isClosed, fails, worker = "Runner.Worker", files } of cases) {
    test(`before a job: ${name} is ${code === 0 ? "allowed" : "refused, and no step runs, also none with always()"}`, () => inside(async ({ root, write, read, env }) => {
      write("event.json", typeof event === "string" ? event : JSON.stringify(event));
      // Without an answer it fails as well.
      write("bin/curl", `#!/bin/sh\nprintf ${http}\n${http === "000" ? "exit 7\n" : ""}`);
      // It can fail too, and that saves no job.
      write("bin/systemctl", `#!/bin/sh\necho "$*" >> "${root}/systemctl"\nexit ${fails ? 1 : 0}\n`);
      const home = "home/.local/share/orchard-checks";
      // One that nobody can read is a link that leads nowhere.
      if (list === null) { write(`${home}/runner/x`, ""); symlinkSync("nowhere", join(root, home, "may-start")); } else if (list !== undefined) write(`${home}/may-start`, list);
      if (before) write(`${home}/refused`, "");
      if (isClosed) chmodSync(join(root, home), 0o555);
      if (df !== undefined) write("bin/df", `#!/bin/sh\necho "${df}"\n`);
      // This test can run inside of a check that GitHub started, so it stays away from the real ones.
      write("left/orchard-from-github-old/file", "");
      mkdirSync(join(root, "left/orchard-from-github-old/closed/inside"), { recursive: true });
      chmodSync(join(root, "left/orchard-from-github-old/closed"), 0);
      symlinkSync("/bin/bash", join(root, "bin", worker));
      // The runner starts the hook like this, and goes on with such a step after it failed.
      const { signal, stdout } = spawnSync(join(root, "bin", worker), ["-c", `${files ? `ulimit -n ${files}; ` : ""}bash --noprofile --norc -e -o pipefail "$1"; echo "ended with $?"; echo ran > "$2"`, "worker", join(ROOT, "scripts/github/before-job.sh"), join(root, "ran")], {
        env: { ...env, LIGHT_MOST_USED: "100000", LIGHT_LEAST_FREE: "0", ...more, ORCHARD_REFUSE_AFTER: "0", ORCHARD_LEFT_IN: join(root, "left"), GITHUB_REPOSITORY: repository, GITHUB_EVENT_NAME: kind, GITHUB_EVENT_PATH: join(root, "event.json") }, encoding: "utf8",
      });
      assert.equal(read("ran"), code === 0 ? "ran\n" : "", stdout);
      assert.equal(signal, code === 0 ? null : "SIGKILL");
      assert.match(stdout, code === 0 ? /^Allowed: .*\nended with 0\n$/ : /^Refused: /);
      assert.equal(existsSync(join(root, "left/orchard-from-github-old")), code !== 0);
      if (code !== 0) chmodSync(join(root, "left/orchard-from-github-old/closed"), 0o700);
      if (isClosed) chmodSync(join(root, home), 0o755);
      assert.equal(existsSync(join(root, home, "refused")), counts, "Whether the next refusal stops the runner");
      assert.equal(read("systemctl"), stops ? "--user disable --now --no-block orchard-checks.service\n" : "");
    }));
  }

  const BRANCH = "a\"b'$(touch owned);`touch owned` & c | $HOME";
  /** Runs both steps in a copy with the scripts, where `check` stands for check.mjs. */
  const job = (check, { branch = BRANCH, cutAfter } = {}) => inside(async ({ root, write, read, env }) => {
    const repo = join(root, "repo"), git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd: repo, encoding: "utf8", env }).trim();
    mkdirSync(join(root, "home/.cache/orchard"), { recursive: true });
    scriptsTo(repo);
    git("init", "--quiet");
    git("add", ".");
    git("commit", "--quiet", "-m", "Begin");
    git("update-ref", ORIGINS, "HEAD");
    write("event.json", JSON.stringify(ofPull(branch)));
    write("bin/gh", `#!/bin/sh\n{ printf '%s\\n' "$@"; echo "== the end"; } >> "${root}/said"\n`);
    write("bin/mise", `#!/bin/bash\ncase "$*" in *check.mjs*) shift 4; printf '%s\\n' "$*" "$GH_TOKEN$GITHUB_SHA$CI$RUNNER_TEMP" "$TMPDIR" > "${root}/asked"; . "${root}/check" ;; esac\n`);
    write("check", check);
    write("summary", "");
    mkdirSync(join(root, "temp"));
    const given = { ...env, SHA: git("rev-parse", "HEAD"), CI: "true", GH_TOKEN: "secret", GITHUB_SHA: "x", GITHUB_REPOSITORY: "a/b", GITHUB_SERVER_URL: "https://x", GITHUB_RUN_ID: "7",
      GITHUB_EVENT_PATH: join(root, "event.json"), GITHUB_STEP_SUMMARY: join(root, "summary"), RUNNER_TEMP: join(root, "temp") };
    const step = async (what, until) => {
      const child = spawn(process.execPath, ["scripts/github/checks.mjs", what], { cwd: repo, env: given, stdio: ["ignore", "pipe", "inherit"] });
      let said = "";
      child.stdout.on("data", part => said += part);
      const ends = new Promise(done => child.on("close", done));
      for (const end = performance.now() + 20_000; until && !read(until); await pause(20)) assert(performance.now() < end, said);
      if (until) child.kill("SIGINT");
      return { code: await ends, said };
    };
    const first = await step("run", cutAfter), second = await step("say");
    assert.equal(existsSync(join(repo, "owned")), false);
    const [flags, secrets, temporary] = read("asked").split("\n");
    assert.deepEqual([flags, secrets], [`--verbose --quick ${ORIGINS} --browser`, ""]);
    assert(temporary.includes("orchard-from-github-") && !existsSync(temporary), "What the check put into its own folder is gone");
    // It says the result once, and otherwise only reads the issues.
    const [status, ...others] = read("said").split("== the end\n").slice(0, -1);
    assert.deepEqual(others.map(one => one.split("\n").slice(0, 2)), [["api", "repos/{owner}/{repo}/issues?labels=chance&state=all&per_page=100"]]);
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
