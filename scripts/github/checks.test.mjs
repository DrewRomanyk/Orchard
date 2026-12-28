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
import { hasRepeated } from "../what-ran.mjs";
import { choose, judge, share, shareOf, soFar, WHO, wordFor } from "./checks.mjs";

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
  assert.deepEqual(of(0, report([GOOD])), { state: "success", title: "Passed only what the changes need: 12 tests, 2 skipped. Without the Mac's part", text: "Left out here:\n  The Mac's part. On a Mac: x" });
  assert.match(of(0, report([GOOD], { left: "The Mac's part, which this change needs. Because of a.mjs. On a Mac: x" })).title, /A Mac still has to run its part$/);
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

test("a quick check says that it is no permission to merge, and its words fit into a status", () => {
  const { state, title } = judge({ code: 0, runs: "the quick check", log: report([["pass", "Web", "pass 12345\nfail 0\nskipped 123"]], { runs: "the quick check", left: "The Mac's part, which this change needs. Because of a.mjs. On a Mac: x" }) });
  assert.deepEqual([state, title], ["success", "Passed the quick check: 12345 tests, 123 skipped. No permission to merge: the joint check runs the whole. A Mac still has to run its part"]);
  assert(title.length <= 140, `${title.length}`);
  assert(hasRepeated({ state, description: title }));
  assert(!hasRepeated({ state: "failure", description: title }) && !hasRepeated(undefined));
});

test("while a check runs, the status says what it said last on its way", () => inside(async ({ root, write, read, env }) => {
  assert.equal(soFar("a\nSo far: x failed. The rest still runs.\nb\nSo far: y\n"), "So far: y");
  assert.equal(soFar(`So far: ${"x".repeat(500)}`).length, 140);
  assert.equal(soFar("a\n"), "");
  const repo = join(root, "repo"), git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd: repo, encoding: "utf8" }).trim();
  for (const name of ["first-wrong.mjs", "what-ran.mjs", "chance.mjs", "chance-issues.mjs", "repeat.mjs", "on-a-mac.mjs", "rust-files.mjs", "github/checks.mjs"]) write(`repo/scripts/${name}`, readFileSync(join(ROOT, "scripts", name), "utf8"));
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
  git("update-ref", "refs/remotes/origin/next", "HEAD");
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
    const { text } = judge({ code: 1, runs: "the quick check", log: report([["FAIL", "Script: join", stdout]]) });
    assert.match(text, /^== Script: join: not ok 1 - one \\# breaks {2}left is not right\nfailed: one # breaks\nfailed: two breaks\n\n/);
    assert.match(text, /error: 'left is not right'[^]*a\.test\.mjs[^]*error: 'why'/);
    assert.doesNotMatch(text, /node:internal|duration_ms/);
    writeFileSync(join(folder, "a.test.mjs"), 'throw new Error("cannot begin");');
    const ended = spawnSync(process.execPath, ["--test", "--test-reporter", "tap", join(folder, "a.test.mjs")], { encoding: "utf8", env: { PATH: process.env.PATH } });
    assert.match(judge({ code: 1, runs: "the quick check", log: report([["FAIL", "Script: join", ended.stdout]]) }).text, /^failed: .*a\.test\.mjs$[^]*cannot begin/m);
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

test("a joint pull request counts only as join.mjs wrote it down", () => {
  const of = (code, said) => judge({ code, said, log: "", runs: "the whole", train: "one" }).state;
  const passed = "**Linux, the whole, at abcdef1: passed.** 5 passed.\n";
  assert.equal(of(0, `${passed}\nWritten down: https://x\n`), "success");
  assert.equal(of(0, passed), "failure");
  assert.equal(of(1, `${passed}\nWritten down: https://x\n`), "failure");
  assert.equal(of(1, "**Linux, the whole, at abcdef1: FAILED.** 5 passed.\nWritten down: https://x\n"), "failure");
  assert.equal(of(1, "It took longer than a minute."), "error");
  assert.equal(of(0, ""), "error");
  assert.equal(of(75, `${passed}\nWritten down: https://x\n`), "error");
});

test("a half counts only as the half that the job took", () => {
  const of = (half, what, is = "passed") => judge({ code: 0, half, log: "", runs: "the whole", train: "one", said: `**Linux, ${what}, at abcdef1: ${is}.** 5 passed.\n\nWritten down: https://x\n` });
  assert.deepEqual([of("rest", "all but the pages").state, of("rest", "all but the pages").title], ["success", "Passed all but the pages, for the joint merge"]);
  assert.equal(of("pages", "the pages", "passed, with 1 test that failed once").title, "Passed, with 1 test that failed once. The pages, for the joint merge");
  for (const [half, what] of [["rest", "the pages"], ["pages", "all but the pages"], ["pages", "the whole"], [undefined, "the pages"], [undefined, "all but the pages"]]) assert.equal(of(half, what).state, "error", `${half} ${what}`);
});

/** GitHub's statuses of a commit, the newest first, from words in the order in which they came. */
const words = (...some) => some.map((description, at) => ({ id: at + 1, context: WHO, description })).toReversed();

test("two jobs of a joint check share it by what both have written, and one alone takes all of it", () => {
  const here = (part, processors = 16, key = "7.1") => wordFor(key, part, "here", processors), alone = part => wordFor("7.1", part, "alone", 16);
  const both = (...some) => [1, 2].map(part => shareOf(words(...some), "7.1", part));
  assert.deepEqual(both(), [undefined, undefined]);
  assert.deepEqual(both(here(1)), [undefined, undefined]);
  assert.deepEqual(both(here(1, 16), here(2, 10)), ["rest", "pages"]);
  assert.deepEqual(both(here(1, 10), here(2, 16)), ["pages", "rest"]);
  assert.deepEqual(both(here(2, 10), here(1, 16)), ["rest", "pages"]);
  assert.deepEqual(both(here(2), here(1)), ["rest", "pages"]);
  assert.deepEqual(both(here(1), alone(1)), ["whole", undefined]);
  // It came while the other gave up. The other sees it once it looks again.
  assert.deepEqual(both(here(1), here(2), alone(1)), ["rest", "pages"]);
  assert.deepEqual(both(here(1), here(2), alone(1), alone(2)), ["rest", "pages"]);
  // It came after that.
  assert.deepEqual(both(here(1), alone(1), here(2)), ["whole", "nothing"]);
  assert.deepEqual(both(here(2), alone(2), here(1)), ["nothing", "whole"]);
  // Another try, another run and another status are nobody.
  assert.deepEqual(both(here(1), here(2, 16, "7.2"), here(2, 16, "17.1")), [undefined, undefined]);
  assert.equal(shareOf([...words(here(1)), { id: 9, context: "Linux", description: here(2) }], "7.1", 1), undefined);
});

test("however two jobs come and go, all is checked", async () => {
  const wait = 60;
  for (const late of [0, 20, 40, 50, 55, 60, 65, 70, 80, 150]) {
    const there = [], of = part => share({ key: "7.1", part, processors: 16 - part, most: wait, step: 5,
      read: async () => { await pause(2); return there.toReversed(); }, write: async description => { await pause(2); there.push({ id: there.length + 1, context: WHO, description }); } });
    const took = await Promise.all([of(1), pause(late).then(() => of(2))]);
    assert(["rest pages", "whole nothing"].includes(took.join(" ")), `${late}: ${took}`);
  }
  const there = [];
  assert.equal(await share({ key: "7.1", part: 2, processors: 10, most: 20, step: 5, read: () => there, write: description => there.push({ id: there.length, context: WHO, description }) }), "whole");
});

test("two jobs of one joint check each run their half, and the status says how both ended", () => inside(async ({ root, write, read, env }) => {
  const repo = join(root, "repo"), git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd: repo, encoding: "utf8" }).trim();
  for (const name of ["first-wrong.mjs", "what-ran.mjs", "chance.mjs", "chance-issues.mjs", "repeat.mjs", "on-a-mac.mjs", "rust-files.mjs", "github/checks.mjs"]) write(`repo/scripts/${name}`, readFileSync(join(ROOT, "scripts", name), "utf8"));
  write("repo/scripts/lane.mjs", "export const [NO_RESULT, REPLACED] = [76, 75];");
  // What it says of both is what the file `both` has, one line for each time that somebody asks.
  write("repo/scripts/join.mjs", `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { HALVES } from "./what-ran.mjs";
const [what, , , , half] = process.argv.slice(2);
if (what === "halves") {
  const [now, ...more] = readFileSync("${root}/both", "utf8").trim().split("\\n");
  if (more.length > 0) writeFileSync("${root}/both", more.join("\\n"));
  console.log(now);
} else {
  appendFileSync("${root}/asked", process.argv.slice(2).join(" ") + "\\n");
  if (existsSync("${root}/lost")) process.exit(76);
  console.log("**Linux, " + (HALVES[half] ?? "the whole") + ", at abcdef1: passed.** 5 passed.\\n\\nWritten down: https://x");
}`);
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "-m", "Begin");
  git("update-ref", "refs/remotes/origin/next", "HEAD");
  write("event.json", JSON.stringify(ofPull("train/one")));
  write("statuses.json", "[]");
  write("bin/gh", `#!${process.execPath}
const { readFileSync, renameSync, writeFileSync, rmdirSync, mkdirSync } = require("node:fs"), path = "${root}/statuses.json", args = process.argv.slice(2);
for (;;) try { mkdirSync(path + ".lock"); break; } catch {}
const now = JSON.parse(readFileSync(path, "utf8")), fields = Object.fromEntries(args.flatMap((one, at) => args[at - 1] === "-f" ? [[one.slice(0, one.indexOf("=")), one.slice(one.indexOf("=") + 1)]] : []));
if (args[1].includes("/issues")) process.exitCode = 1;
else if (fields.context) writeFileSync(path, JSON.stringify([{ id: now.length + 1, ...fields }, ...now]));
else console.log(JSON.stringify(args[1].includes("/statuses") ? now : { statuses: now }));
rmdirSync(path + ".lock");
`);
  const sha = git("rev-parse", "HEAD");
  const job = (what, part, attempt = 1) => new Promise((done) => {
    mkdirSync(join(root, `${part}/temp`), { recursive: true });
    const child = spawn(process.execPath, ["scripts/github/checks.mjs", what], { cwd: repo, stdio: ["ignore", "pipe", "inherit"], env: { ...env, SHA: sha, PART: String(part), GITHUB_REPOSITORY: "a/b", GITHUB_SERVER_URL: "https://x", TMPDIR: root, GITHUB_RUN_ID: "7", GITHUB_RUN_ATTEMPT: String(attempt), GITHUB_EVENT_PATH: join(root, "event.json"), GITHUB_STEP_SUMMARY: join(root, "summary"), RUNNER_TEMP: join(root, `${part}/temp`) } });
    let said = "";
    child.stdout.on("data", part => said += part);
    child.on("close", code => done({ code, said }));
  });
  const both = (...some) => write("both", some.map(one => JSON.stringify(one)).join("\n")), last = context => JSON.parse(read("statuses.json")).find(one => one.context === context);
  assert.deepEqual((await Promise.all([job("run", 1), job("run", 2)])).map(one => one.code), [0, 0]);
  assert.deepEqual(read("asked").trim().split("\n").toSorted(), ["check one --here --half pages", "check one --here --half rest"]);
  both({ state: "pending", says: "x" });
  assert.equal((await job("say", 2)).code, 0);
  assert.deepEqual([last("Linux").state, last("Linux").description], ["pending", "One half has ended: Passed the pages, for the joint merge"]);
  // The other job ends while this one says that it still runs.
  both({ state: "pending", says: "x" }, { state: "success", says: "both" });
  assert.equal((await job("say", 1)).code, 0);
  assert.deepEqual([last("Linux").state, last("Linux").description], ["success", "Passed the whole in two halves, for the joint merge. both"]);

  // Cut in the middle: the half says so, and still names the result that it had before.
  write("statuses.json", JSON.stringify([{ id: 1, context: "join/Linux: the pages", state: "pending", target_url: "https://x/#commitcomment-1" }]));
  rmSync(join(root, "2/temp/outcome.json"));
  both({ state: "error", says: "the pages: none" });
  assert.equal((await job("say", 2)).code, 1);
  assert.deepEqual([last("join/Linux: the pages").state, last("join/Linux: the pages").target_url, last("Linux").state], ["error", "https://x/#commitcomment-1", "error"]);

  // It has a result, and nobody could write it down.
  write("statuses.json", JSON.stringify([{ id: 1, context: "join/Linux: the pages", state: "pending", target_url: "https://x/#commitcomment-1" }]));
  writeFileSync(join(root, "2/temp/outcome.json"), JSON.stringify({ commit: sha, state: "failure", title: "Failed" }));
  assert.equal((await job("say", 2)).code, 1);
  assert.deepEqual([last("join/Linux: the pages").state, last("join/Linux: the pages").target_url], ["error", "https://x/#commitcomment-1"]);
  // One that has a result stays as join.mjs wrote it.
  write("statuses.json", JSON.stringify([{ id: 1, context: "join/Linux: the pages", state: "failure" }]));
  await job("say", 2);
  assert.equal(JSON.parse(read("statuses.json")).filter(one => one.context.startsWith("join/")).length, 1);

  // A job that ended before it had a part hides no end of the other one, and hides no missing one either.
  for (const name of ["outcome", "taken"]) rmSync(join(root, `2/temp/${name}.json`));
  for (const [state, says] of [["success", "success"], ["failure", "failure"], ["pending", "error"]]) {
    both({ state, says: "the whole" });
    assert.equal((await job("say", 2)).code, 1);
    assert.equal(last("Linux").state, says);
  }

  // Nobody else came in time, and then this one had nothing to do.
  const word = (part, what) => ({ context: WHO, description: wordFor("7.2", part, what, 99) });
  write("statuses.json", JSON.stringify([word(1, "alone"), word(1, "here")].map((one, at) => ({ id: 2 - at, ...one }))));
  write("asked", "");
  for (const what of ["run", "say"]) assert.equal((await job(what, 2, 2)).code, 0);
  assert.deepEqual([read("asked"), last("Linux")], ["", undefined]);
  // A name that begins like a joint change and is none gets two jobs, and one check.
  write("event.json", JSON.stringify(ofPull("train/a_b")));
  rmSync(join(root, "2/temp/taken.json"));
  for (const what of ["run", "say"]) assert.equal((await job(what, 2, 3)).code, 0);
  assert.deepEqual([read("asked"), last("Linux")], ["", undefined]);
}));

test("a joint check with a test that failed once has a title of its own, and one that failed says what is real", () => {
  const of = (code, is, verdict) => judge({ code, log: "", runs: "the whole", train: "one", said: `**Linux, the whole, at abcdef1: ${is}.** 5 passed.\n\n~~~~~\nThe verdict: ${verdict}\n~~~~~\n\nWritten down: https://x\n` });
  const once = of(0, "passed, with 2 tests that failed once", "passed, with 2 tests that failed once");
  assert.deepEqual([once.state, once.title], ["success", "Passed, with 2 tests that failed once. The whole, for the joint merge"]);
  assert.match(once.text, /The verdict/);
  assert.equal(of(1, "passed, with 1 test that failed once", "x").state, "failure");
  assert.equal(of(0, "passed, with luck", "x").state, "error");
  const red = of(1, "FAILED", "FAILED: 1 test failed again, which is real");
  assert.deepEqual([red.state, red.title], ["failure", "FAILED: 1 test failed again, which is real"]);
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

test("the job leaves what failed by chance on next for join.mjs, and lists what nobody repaired", () => inside(async ({ root, write, read, env }) => {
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
  const one = say({ again }, `cat "${root}/issues.json"`);
  assert.equal(one.status, 1);
  assert.match(one.asked, /repos\/a\/b\/check-runs\n[^]*name=Failed by chance\n-f\nhead_sha=\w{40}\n-f\nconclusion=neutral\n[^]*<!-- again \[.*it --\\u003e breaks.*\] -->\n/);
  assert.doesNotMatch(one.asked, /PATCH|labels\[\]/, "it only reads the issues");
  assert.match(one.stdout, /Failed by chance, and nobody repaired it in time:\n {2}#5 a › b, since 2026-01-01/);
  const two = say({}, "exit 1");
  assert.doesNotMatch(two.asked, /check-runs/);
  assert.match(two.stdout, /Nobody could read which tests failed by chance/);
}));

test("next gets the whole, a joint pull request what a merge asks for, and any other the quick check", () => {
  assert.deepEqual(choose(PRIVATE), { branch: "next", runs: "the whole", flags: ["--browser"], leaves: true });
  assert.deepEqual(choose(ofPull("train/one-2")), { branch: "train/one-2", train: "one-2", runs: "the whole" });
  for (const name of ["web/new", "train/$(id)", "train/one --whole", "train/--whole", "a\ntrain/one"]) {
    assert.deepEqual(choose(ofPull(name)), { branch: name, runs: "the quick check", flags: ["--quick", "origin/next", "--browser"] });
  }
});

test("the workflow has the least rights and puts nothing from outside into a command", () => {
  const text = readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8").replaceAll(/^ *#.*$/gm, "");
  assert.deepEqual(/^permissions:\n((?: .+\n)+)/m.exec(text)[1].trim().split(/\n */), ["contents: read", "statuses: write", "checks: write", "issues: read"]);
  assert.equal(text.match(/permissions:/g).length, 1);
  assert.doesNotMatch(text, /pull_request_target|workflow_run|issue_comment|secrets|\buses:|self-hosted/);
  assert.deepEqual([...text.matchAll(/^ {2}(\w+):$/gm)].map(([, name]) => name), ["pull_request", "push", "check"]);
  assert.deepEqual([...text.matchAll(/runs-on: (.+)/g)].map(([, name]) => name), ["orchard-athena"]);
  // Every `run`, in one line or in a block.
  const commands = [...text.matchAll(/^( *)(?:- )?run: (?:\|\n((?:\1 {2,}.*\n)+)|(.+)\n)/gm)].map(([, , block, line]) => block ?? line);
  assert.equal(commands.length, text.match(/\brun: /g).length);
  for (const one of commands) assert.doesNotMatch(one, /\$\{\{/);
  // The variables that a step gets have only what GitHub makes itself, or one of three words.
  const given = [...text.matchAll(/^ +([A-Z_]+): (.+)$/gm)].map(([, name, value]) => `${name} ${value}`);
  assert.deepEqual([...new Set(given)], ["SHA ${{ github.event.pull_request.head.sha || github.sha }}",
    "PART ${{ matrix.part }}",
    "KIND ${{ (github.event.action == 'labeled' && github.event.label.name != 'check' || github.event.action == 'ready_for_review' && contains(github.event.pull_request.labels.*.name, 'check')) && 'nothing' || github.event.pull_request.draft && !contains(github.event.pull_request.labels.*.name, 'check') && 'draft' || 'check' }}", "GH_TOKEN ${{ github.token }}"]);
  // Two jobs only for a joint change. What fails in one does not stop the other.
  const parts = new Function("github", "startsWith", "fromJSON", `return ${/^ {8}part: \$\{\{ (.+) \}\}$/m.exec(text)[1]}`);
  const jobs = head_ref => parts({ head_ref }, (all, one) => (all ?? "").startsWith(one), JSON.parse);
  assert.deepEqual([jobs("train/one"), jobs("web/train/one"), jobs(undefined)], [[1, 2], [1], [1]]);
  assert.match(text, /^ {6}fail-fast: false$/m);
  // GitHub and gh count a job that was skipped as good.
  assert.doesNotMatch(text, /^ {4}if:/m);
});

test("each push, the label and a finished draft get one check, and nothing else gets or stops one", () => {
  const text = readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8");
  // Of what GitHub's expressions can do, these use only what JavaScript means by it too.
  const [group, name, kind] = [/^ {2}group: \$\{\{ (.+) \}\}$/m, /^ {4}name: \$\{\{ (.+) \}\}$/m, /^ {6}KIND: \$\{\{ (.+) \}\}$/m].map(one => {
    const expression = one.exec(text)[1].replaceAll("github.event.pull_request.labels.*.name", "labels").replaceAll(/(?<=[a-z_])\.(?=[a-z])/g, "?.");
    return new Function("github", "labels", "contains", `return ${expression}`);
  });
  for (const [action, { draft = false, labels = [], label }, is, says] of [
    ["opened", {}, "check", "Check"], ["synchronize", {}, "check", "Check"], ["ready_for_review", {}, "check", "Check"], ["labeled", { label: "check", labels: ["check"] }, "check", "Check"],
    ["opened", { draft: true }, "draft", "Not checked, because it is a draft"], ["synchronize", { draft: true, labels: ["other"] }, "draft", "Not checked, because it is a draft"],
    ["labeled", { draft: true, label: "check", labels: ["check"] }, "check", "Check"], ["synchronize", { draft: true, labels: ["check"] }, "check", "Check"],
    // It had its check already as a draft.
    ["ready_for_review", { labels: ["check"] }, "nothing", "Nothing new to check"],
    ["labeled", { label: "other", labels: ["other", "check"] }, "nothing", "Nothing new to check"], ["labeled", { draft: true, label: "other", labels: ["other"] }, "nothing", "Nothing new to check"],
  ]) {
    const github = { event_name: "pull_request", run_id: "own", event: { action, number: 7, ...(label && { label: { name: label } }), pull_request: { draft } } };
    const given = [github, labels, (all, one) => all.includes(one)], why = `${action} ${labels} ${draft}`;
    assert.equal(kind(...given), is, why);
    assert.equal(name(...given), says, why);
    assert.equal(group(...given), is === "nothing" ? "own" : 7, why);
  }
  const push = [{ event_name: "push", run_id: "own", event: {} }, [], () => false];
  assert.deepEqual([group(...push), name(...push), kind(...push)], ["next", "Check", "check"]);
});

test("a job that has nothing to check says so, and fails if it cannot tell", { skip: process.platform !== "linux" && "The runner is on Linux" }, () => inside(({ root, write, read, env }) => {
  const text = readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8");
  const [, block] = /name: Say what happens\n[\s\S]*?run: \|\n((?: {10}.*\n)+)/.exec(text);
  write("step.sh", block);
  const RUNS_NOW = /state=pending\n-f\ndescription=The check runs/;
  for (const [kind, there, code, said, part = 1, ref = ""] of [
    // GitHub gives two jobs to a name that only begins like a joint change. The second one says nothing.
    ["check", "0", 0, RUNS_NOW, 2, "train/one-2"], ["check", "0", 0, /^$/, 2, "train/a_b"], ["check", "0", 0, /^$/, 2, "train/a/b"], ["check", "0", 0, /^$/, 2, "Train/a"], ["check", "0", 0, RUNS_NOW, 1, "train/a_b"],
    ["check", "0", 0, /state=pending\n-f\ndescription=The check runs/], ["check", "2", 0, /^$/], ["check", undefined, 1, /^$/], ["draft", "", 0, /state=pending\n-f\ndescription=Not checked, because it is a draft/],
    ["nothing", "0", 0, /state=pending\n-f\ndescription=Not checked\./], ["nothing", "1", 0, /^$/], ["nothing", undefined, 1, /^$/],
  ]) {
    write("said", "");
    write("asked", "");
    write("bin/gh", `#!/bin/sh\ncase "$2" in */status | */commits/*) printf '%s' "$4" > "${root}/asked"; ${there === undefined ? "exit 1" : `echo ${there}`} ;; *) printf '%s\\n' "$@" > "${root}/said" ;; esac\n`);
    // As GitHub starts it.
    const { status } = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", join(root, "step.sh")], { env: { ...env, KIND: kind, SHA: "a", GITHUB_REPOSITORY: "a/b", GITHUB_RUN_ID: "7", GITHUB_RUN_ATTEMPT: "1", PART: String(part), GITHUB_HEAD_REF: ref } });
    assert.equal(status, code, `${kind} ${there}`);
    assert.match(read("said"), said);
    // Only what this very try of this run has written.
    if (kind === "check" && read("asked")) assert.equal(read("asked"), '[.[] | select(.description // "" | startswith("7.1, job "))] | length');
  }
  // Where the commit never came, the job says so, but not over what the other job of this run says.
  write("step.sh", /name: Result\n[\s\S]*?run: \|\n((?: {10}.*\n)+)/.exec(text)[1]);
  for (const [there, said] of [["0", /state=error/], ["2", /^$/], [undefined, /^$/]]) {
    write("said", "");
    write("bin/gh", `#!/bin/sh\ncase "$2" in */commits/*) ${there === undefined ? "exit 1" : `echo ${there}`} ;; *) printf '%s\\n' "$@" > "${root}/said" ;; esac\n`);
    const { status } = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", join(root, "step.sh")], { cwd: root, env: { ...env, SHA: "a", GITHUB_REPOSITORY: "a/b", GITHUB_RUN_ID: "7", GITHUB_RUN_ATTEMPT: "1" }, stdio: "ignore" });
    assert.notEqual(status, 0);
    assert.match(read("said"), said, String(there));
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
  assert.match(read("config"), /^abc --unattended --url https:\/\/github\.com\/DrewRomanyk\/Orchard --name second --no-default-labels --labels orchard-athena /);
  assert.equal(read("gh"), "");
  assert.match(read("systemctl"), /restart orchard-checks/);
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
  const job = (check, { branch = BRANCH, cutAfter } = {}) => inside(async ({ root, write, read, env }) => {
    const repo = join(root, "repo"), git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd: repo, encoding: "utf8", env }).trim();
    mkdirSync(join(root, "home/.cache/orchard"), { recursive: true });
    mkdirSync(join(repo, "scripts/github"), { recursive: true });
    for (const name of ["first-wrong.mjs", "lane.mjs", "what-ran.mjs", "join.mjs", "chance.mjs", "chance-issues.mjs", "repeat.mjs", "on-a-mac.mjs", "rust-files.mjs", "github/checks.mjs"]) copyFileSync(join(ROOT, "scripts", name), join(repo, "scripts", name));
    git("init", "--quiet");
    git("add", ".");
    git("commit", "--quiet", "-m", "Begin");
    git("update-ref", "refs/remotes/origin/next", "HEAD");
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
    assert.deepEqual([flags, secrets], ["--verbose --quick origin/next --browser", ""]);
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
