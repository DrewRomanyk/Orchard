// Guards rights: a try counts for no merge, gets no token and no right to write, and turns nothing that is sent along into a command
// node --test scripts/try.test.mjs
// What may be tried on GitHub's computers, when a try has to wait or go, and what is said of it. GitHub is played here.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { commandsOf, endOf, firstPlace, freePlace, LIMIT, makesRoom, MOST, OF_A_CHECK, readWhat, sayEnd, sayWaits, unmetOf, wants } from "./try.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url)), SHA = "a".repeat(40);
const of = (...tests) => readWhat({ tests });

test("only files of tests and plain names can be sent, and what a shell or a log could obey cannot", () => {
  for (const one of ["journeys/one-tap.rs", "journeys/one-tap.rs it_works", "crates/core/src/lib.rs wait::*", "crates/runner/tests/process.rs below::a", "web/tests/browser/ask.spec.ts", "web/tests/host/one-tap.spec.ts a tap (phone)", "scripts/merge.test.mjs nothing merges that is a draft, goes elsewhere", "scripts/github/parts.test.mjs"]) assert.equal(of(one).tests.length, 1, one);
  for (const one of ["", " ", "x", "journeys/one-tap", "/etc/passwd", "../journeys/one-tap.rs", "journeys/../x.rs", "journeys/a.rs;id", "journeys/$(id).rs", "--help", "-x.rs", "scripts/merge.mjs", "scripts/x/merge.test.mjs", "web/tests/panel/a.spec.ts", "web/playwright.config.ts", "kinds/x/a.test.mjs",
    "journeys/a.rs a b", "journeys/a.rs a;b", "journeys/a.rs -x", "scripts/a.test.mjs $(id)", "scripts/a.test.mjs `id`", "scripts/a.test.mjs --eval", "scripts/a.test.mjs a\nb", "scripts/a.test.mjs a\"b", "scripts/a.test.mjs a\\b", "scripts/a.test.mjs a|b", "scripts/a.test.mjs a&b", "scripts/a.test.mjs a>b", `scripts/a.test.mjs ${"a".repeat(201)}`, 5, null]) {
    assert.throws(() => of(one), /is no file of tests|is no name of a test|is a text/, String(one));
  }
  for (const what of [{ tests: [] }, { tests: "journeys/a.rs" }, {}, { tests: Array(21).fill("journeys/a.rs") }, { tests: ["journeys/a.rs"], command: "id" }, ...[0, 21, 1.5, "3", NaN].map(times => ({ tests: ["journeys/a.rs"], times })), { tests: ["journeys/a.rs"], project: "phone" }, { tests: ["web/tests/browser/a.spec.ts"], project: "x" }, { tests: ["journeys/a.rs", "scripts/a.test.mjs"] }]) {
    assert.throws(() => readWhat(what), undefined, JSON.stringify(what));
  }
});

test("each kind gets its own commands, in which a name is one word and no pattern", () => {
  const packages = [{ name: "orchard-host", targets: [{ name: "one-tap", kind: ["test"], src_path: "/x/journeys/one-tap.rs" }, { name: "orchard_host", kind: ["lib"], src_path: "/x/crates/host/src/lib.rs" }] }];
  const play = (what, ...more) => commandsOf(readWhat(what), ...more).play;
  const rust = commandsOf(readWhat({ tests: ["journeys/one-tap.rs a", "journeys/one-tap.rs b", "crates/host/src/lib.rs wait::*"], times: 3 }), packages);
  assert.deepEqual(rust.build, [["cargo", "test", "--no-run", "--locked", "-p", "orchard-host", "--test", "one-tap", "--lib", "--all-features"]]);
  assert.deepEqual(rust.play[0].slice(1), ["scripts/rust-tests.mjs", "--limit", "600", "--times", "3", "--only", "journeys/one-tap.rs a", "--only", "journeys/one-tap.rs b", "--only", "crates/host/src/lib.rs wait::*", "--", "-p", "orchard-host", "--test", "one-tap", "--lib", "--all-features"]);
  assert.throws(() => play({ tests: ["crates/host/src/orchard/runs.rs"] }, packages), /Cargo has no program of tests that begins with/);
  assert.deepEqual(play({ tests: ["web/tests/browser/ask.spec.ts a tap (phone)", "web/tests/browser/ask.spec.ts b"], times: 5, project: "phone" }), [["pnpm", "--dir", "web", "test:browser", "tests/browser/ask.spec.ts", "--grep=a tap \\(phone\\)|b", "--project=phone", "--repeat-each=5", "--reporter=list"]]);
  assert.deepEqual(commandsOf(of("web/tests/host/a.spec.ts")).build, [["cargo", "build", "--locked", "-p", "orchard-host", "--bins", "--examples"]]);
  assert.deepEqual(play({ tests: ["scripts/a.test.mjs what is (it)?"], times: 2 }).map(one => one.slice(1)), Array(2).fill(["--test", "--test-reporter=tap", "--test-name-pattern=what is \\(it\\)\\?", "scripts/a.test.mjs"]));
  // One file that is meant whole must not lose tests to the name of another one.
  assert.deepEqual(play({ tests: ["scripts/a.test.mjs", "scripts/b.test.mjs x"] }).map(one => one.slice(3)), [["scripts/a.test.mjs"], ["--test-name-pattern=x", "scripts/b.test.mjs"]]);
});

test("whatever was asked for and met no test is named", () => {
  const unmet = (tests, text, command = []) => unmetOf(readWhat({ tests }), [{ command, text }]);
  const page = "  \x1b[32m✓\x1b[39m   1 [phone] › tests/browser/ask.spec.ts:40:1 › a group › a new task (3.1s)\n  -   2 [phone] › tests/browser/ask.spec.ts:64:1 › what is written stays\n";
  assert.deepEqual(unmet(["web/tests/browser/ask.spec.ts a group a New task", "web/tests/browser/ask.spec.ts written"], page), []);
  assert.deepEqual(unmet(["web/tests/browser/ask.spec.ts nobody wrote this", "web/tests/browser/ask.spec.ts written"], page), ["web/tests/browser/ask.spec.ts nobody wrote this"]);
  assert.deepEqual(unmet(["web/tests/browser/task.spec.ts", "web/tests/browser/ask.spec.ts"], page), ["web/tests/browser/task.spec.ts"], "a file is no part of another's name");
  assert.deepEqual(unmet(["journeys/a.rs x", "journeys/a.rs y"], "Not tried: a y is no test that runs on this computer by itself.\nNot tried: a z needs w\ntest result: ok. 1 passed; 0 failed;"), ["a y"]);
});

const END = { is: "tried", passed: 5, failed: 0, skipped: 0, code: 0, tests: [], more: 0, notTried: [], why: "", took: {} };
test("no words of a try sound like a check that passed, and nothing without a test is good", () => {
  const good = sayEnd(END, SHA);
  assert.deepEqual([good.code, good.text], [0, "Nothing failed at aaaaaaa on a computer of GitHub: 5 tried. This is no check and counts for no merge."]);
  const others = [
    [1, /^FAILED .*: 2 of 5\n {2}a b\n {2}c\n\nwhy$/s, { ...END, passed: 3, failed: 2, code: 1, tests: ["a b", "c"], why: "why" }],
    [1, /^FAILED .*: 0 of 5, and it ended with 3/, { ...END, code: 3 }],
    [1, /^DOES NOT BUILD .*\.\nerror: x$/, { is: "build", why: "error: x" }],
    [3, /^NO RESULT .*: no test ran\.$/, { ...END, passed: 0 }],
    [3, /^NO RESULT .*: no test ran, and 2 were skipped\.$/, { ...END, passed: 0, skipped: 2 }],
    [3, /^NO RESULT .*: no test ran\.\nNo test ran for these\..*\n {2}x y$/, { ...END, passed: 0, code: 1, isNothing: true, unmet: ["x y"] }],
    [3, /^NO RESULT for all that was asked .*: of 5 others nothing failed\. .*no check.*\nNo test ran for these\..*\n {2}x y$/, { ...END, unmet: ["x y"] }],
    [1, /^FAILED .*: 0 of 5, and it ended with 1/, { ...END, code: 1, isNothing: true }],
    [1, /^FAILED .*: 1 of 6\n {2}a\nNo test ran for these\./, { ...END, failed: 1, code: 1, tests: ["a"], unmet: ["x y"] }],
    [3, /^NO RESULT .*the packages/, { is: "install", why: "" }],
    [3, /^NO RESULT /, undefined],
  ];
  for (const [code, words, end] of others) {
    const said = sayEnd(end, SHA);
    assert.equal(said.code, code);
    assert.match(said.text, words);
  }
  for (const { text } of [good, ...others.map(([, , end]) => sayEnd(end, SHA))]) assert.doesNotMatch(text, /\bpass(ed)?\b|\bgreen\b|\bsuccess/i);
  assert.match(sayEnd({ ...END, notTried: ["Not tried: x needs y"] }, SHA).text, /\nNot tried: x needs y$/);
  const line = end => `2026-12-29T02:00:00.1234567Z TRIED ${JSON.stringify(end)}`;
  assert.equal(endOf(`${line(END)}\n${line({ ...END, failed: 1 })}\r\n`).failed, 1, "a test can print such a line, and the last one is ours");
  for (const end of ["\u2028", "\u2029"]) {
    assert.equal(endOf(`${line(END)}\n${line({ ...END, failed: 1, why: `left${end}right` })}\n`).failed, 1, "a pattern would see two lines there");
    assert.equal(endOf(`x${end}${line(END)}\n`), undefined, "nor does one begin there");
  }
  assert.equal(endOf("x\n"), undefined);
});

const job = (name, status = "in_progress", created_at = "2026-12-29T00:00:00Z") => ({ name, status, created_at });
const check = (id = 1, status = "in_progress") => ({ id, status, path: ".github/workflows/github.yml", display_title: "x" });
const tried = (id, place, status = "in_progress") => ({ id, status, path: ".github/workflows/try.yml", display_title: `Try, which is no check, in place ${place}` });
test("a try begins only if every check that runs can still have all that it may want", () => {
  const begins = [job("Plan", "completed"), job("Build"), job("plugins"), job("small")], behind = [job("Build", "completed"), job("small", "completed"), ...[1, 2, 3].map(at => job(`rust:${at}/3`))];
  assert.deepEqual([wants([job("Plan")]), wants([]), wants(begins), wants(behind), wants([job("Plan", "completed"), job("small")])], [OF_A_CHECK, OF_A_CHECK, OF_A_CHECK, 3, 1]);
  assert.deepEqual(freePlace([], []), { place: "1" });
  assert.deepEqual(freePlace([check(), tried(5, 1), tried(6, 3), tried(7, 2, "completed")], [begins]), { place: "2" });
  assert.match(freePlace([check(1), check(2)], [begins, begins]).why, /^2 checks may want 22 of GitHub's 20 computers$/);
  assert.deepEqual(freePlace([check(1), check(2)], [begins, behind]), { place: "1" });
  // With 11 and 6 wanted there is room for two more, whoever takes it.
  const six = Array.from({ length: 6 }, (_, at) => job(`rust:${at}/6`));
  assert.deepEqual(freePlace([check(1), check(2), tried(5, 1), tried(6, 2)], [begins, six]), { place: "3" });
  assert.equal(freePlace([check(1), check(2), tried(5, 1), tried(6, 2), tried(7, 3)], [begins, six]).by, "checks");
  const all = Array.from({ length: 20 }, (_, at) => job(`rust:${at}/20`));
  assert.deepEqual([freePlace([check(1), check(2)], [begins, begins]).isFull, freePlace([check(1), check(2)], [all, []]).isFull], [false, true], "what they may want, and what they have");
  // As GitHub lists a check that builds nothing.
  const small = is => [["Plan", "completed", "success"], ["lint", is], ["small", "completed", "success"], ["Build", "completed", "skipped"], ["matrix.part", "completed", "skipped"]].map(([name, status, conclusion]) => ({ ...job(name, status), conclusion }));
  assert.deepEqual([wants(small("in_progress")), wants(small("completed"))], [1, 0]);
  assert.match(freePlace([1, 2, 3, 4].map(at => tried(at, at, "queued")), []).why, /^all 4 places/);
  assert.equal(MOST, 4);
});

test("each try that checks put off is counted once, also if it stood behind another one or was killed", () => {
  const at = Date.parse("2026-12-29T03:00:00Z"), of = (of, is, seconds) => ({ at, of, is, seconds });
  assert.match(sayWaits([]), /^Nobody tried anything/);
  // 1 waited, 2 stood behind it and was killed, 3 waited only for other tries, and 1 came again as another process.
  const said = sayWaits([of(9, "began", 5), of(1, "asks"), of(2, "asks"), of(1, "put off"), of(2, "put off"), of(2, "full"), of(3, "asks"), of(1, "began", 300), of(1, "made room"), of(1, "began", 900), of(3, "began", 60), of(1, "asks"), of(1, "put off"), of(1, "began", 100)]);
  assert.equal(said, "Of 4 tries since 2026-12-29 03:00 UTC, 3 were put off because running checks may have wanted all 20 computers of GitHub, 1 of them while there was really none left. Those that began waited 1.7 min in the middle and 20.0 min at most, all their waits together. 1 of them never began or still wait. 1 had to make room for a check, or for one that goes first, after they began.");
  // One that goes first says nothing about how many computers there are too few.
  const first = { ...of(7, "asks"), first: true };
  assert.equal(sayWaits([of(9, "began", 5), of(1, "asks"), of(2, "asks"), of(1, "put off"), of(2, "put off"), of(2, "full"), of(3, "asks"), of(1, "began", 300), of(1, "made room"), of(1, "began", 900), of(3, "began", 60), of(1, "asks"), of(1, "put off"), of(1, "began", 100), first, of(7, "began", 40), { ...first, of: 8 }]), `${said} 2 more went first, and waited 40 s at most.`);
  assert.match(sayWaits([first]), /^Of 0 tries .* 1 more went first/);
});

test("whoever stands behind a try that waits for checks waits for them too", async () => {
  const cache = join(root, "home/.cache/orchard/tries");
  for (const [by, count] of [["checks", 1], ["full", 1], ["tries", 0]]) {
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, "door"), `${process.pid} ${by}`);
    rmSync(join(cache, "waits.jsonl"), { force: true });
    const one = tries({}, "journeys/a.rs");
    while (!(existsSync(join(cache, "waits.jsonl")) && (count === 0 || readFileSync(join(cache, "waits.jsonl"), "utf8").includes("put off")))) await new Promise(done => setTimeout(done, 20));
    await new Promise(done => setTimeout(done, 200));
    one.child.kill("SIGTERM");
    await one;
    assert.equal(readFileSync(join(cache, "waits.jsonl"), "utf8").split("put off").length - 1, count, by);
    assert.equal(readFileSync(join(cache, "waits.jsonl"), "utf8").includes('"full"'), by === "full");
    assert(existsSync(join(cache, "door")), "it is still the other one's");
    rmSync(join(cache, "door"));
  }
});

test("only the youngest try goes, and only if a job of a check waits longer than a moment", () => {
  const now = Date.parse("2026-12-29T00:01:00Z"), waits = [[job("rust:1/3", "queued")]], runs = [check(), tried(5, 1), tried(6, 2), tried(7, 3, "completed")];
  assert.equal(makesRoom(runs, [...waits, []], 0, now), 6);
  assert.equal(makesRoom(runs, waits, 0, now), undefined, "beside one check there is room for all, and GitHub is only slow");
  assert.deepEqual([freePlace([check()], waits, 0, now).by, freePlace([check()], waits, 0, now - 50_000).place], ["checks", "1"], "but nothing begins then");
  assert.equal(makesRoom(runs, [...waits, []], 0, now - 50_000), undefined, "it only just came");
  assert.equal(makesRoom(runs, [[job("rust:1/3")], []], 0, now), undefined);
  const gone = seconds => [...runs, { ...tried(8, 4, "completed"), conclusion: "cancelled", updated_at: new Date(now - seconds * 1000).toISOString() }];
  assert.deepEqual([makesRoom(gone(10), [...waits, []], 0, now), makesRoom(gone(90), [...waits, []], 0, now)], [undefined, 6], "one place at a time");
});

const first = (id, place, status = "in_progress", more = {}) => ({ ...tried(id, place, status), display_title: `Try that goes first for #288, which is no check, in place ${place}`, ...more });
const repeat = (id, status = "in_progress", more = {}) => ({ id, status, path: ".github/workflows/repeat.yml", display_title: "Repeat at a, whole file: b", ...more });
test("one that goes first takes a free place or that of the youngest try, and only one does", () => {
  assert.deepEqual(firstPlace([check(), tried(5, 1), tried(6, 3)]), { place: "2", goes: [] });
  const full = [tried(5, 1), tried(8, 2), tried(6, 3), tried(7, 4)];
  assert.deepEqual(firstPlace(full), { place: "2", goes: [full[1]] });
  // Two of one place, of which one waits for the other.
  const both = [...full, tried(9, 1, "pending")];
  assert.deepEqual(firstPlace(both), { place: "1", goes: [both[0], both[4]] });
  assert.match(firstPlace([first(5, 1)]).why, /^a try for #288 goes first already$/);
  assert.equal(firstPlace([first(5, 1, "completed")]).place, "1");
});

test("no check stops one that goes first, and tries make room for it and for the repeats of a guarding test", () => {
  const now = Date.parse("2026-12-29T00:01:00Z"), waits = [[job("rust:1/3", "queued")], []], since = seconds => ({ created_at: new Date(now - seconds * 1000).toISOString() });
  assert.equal(makesRoom([tried(5, 1), first(6, 2)], waits, 0, now), 5, "the next youngest goes instead");
  assert.equal(makesRoom([first(6, 2)], waits, 0, now), undefined);
  for (const one of [first, (id, place, ...more) => repeat(id, ...more)]) {
    const runs = [tried(5, 1), one(6, 2, "queued", since(30))];
    assert.equal(makesRoom(runs, [], 0, now), 5, "also beside no check");
    assert.match(freePlace(runs, [], 0, now).why, /^something that all merging waits for has no computer yet$/);
    for (const other of [one(6, 2, "queued", since(10)), one(6, 2, "in_progress", since(30)), one(6, 2, "pending", since(30))]) assert.deepEqual([makesRoom([tried(5, 1), other], [], 0, now), freePlace([tried(5, 1), other], [], 0, now).place !== undefined], [undefined, true], other.status);
  }
  assert.equal(makesRoom([tried(5, 1), tried(6, 2, "queued", since(30))], [], 0, now), undefined, "one like all others has no such right");
  // A repeat has a computer too. 19 and one leave none.
  const many = [Array.from({ length: 19 }, (_, at) => job(`rust:${at}/19`))];
  assert.deepEqual([freePlace([], many, 0, now).place, freePlace([repeat(6)], many, 0, now).by, freePlace([repeat(6)], many, 0, now).isFull], ["1", "checks", true]);
});

/** The whole of `main` as GitHub listed run 52488080662 at 9:24 on 2026-12-29: it holds three parts back by `max-parallel`, one for eight minutes. */
const OF_MAIN = [["Plan", "completed"], ["Build", "completed"], ["pages:2/3"], ["plugins", "queued"], ["lint"], ["small", "completed"], ["pages:1/3"], ["pages:3/3"], ["host"], ["rust:3/5"], ["rust:4/5", "queued"], ["rust:1/5"], ["rust:5/5", "queued"], ["rust:2/5"]].map(one => job(...one));
/** One that waits for the run before it has no job there. */
const main = (id, status = "in_progress") => ({ ...check(id, status), event: "push", jobs: status === "pending" ? [] : OF_MAIN });
test("what the whole of main holds back by itself lacks no computer, and what it has still counts", () => {
  const now = Date.parse("2026-12-29T00:01:00Z"), playing = OF_MAIN.filter(one => one.status === "in_progress").length, begins = [job("Plan", "completed"), job("Build")], waits = [job("rust:1/3", "queued")];
  assert.equal(playing, 8);
  assert.deepEqual(freePlace([], [], playing, now), { place: "1" });
  assert.deepEqual(freePlace([tried(5, 1), tried(6, 2), tried(7, 3)], [], playing, now), { place: "4" });
  // 8 and 11 leave one.
  assert.deepEqual(freePlace([], [begins], playing, now), { place: "1" });
  assert.match(freePlace([tried(5, 1)], [begins], playing, now).why, /^1 check and a whole run of main may want 19 of GitHub's 20 computers$/);
  assert.deepEqual([freePlace([tried(5, 1)], [Array.from({ length: 11 }, (_, at) => job(`rust:${at}/11`))], playing, now).isFull, freePlace([tried(5, 1)], [begins], playing, now).isFull], [true, false]);
  assert.deepEqual([makesRoom([tried(5, 1)], [], playing, now), makesRoom([tried(5, 1)], [waits], playing, now), makesRoom([tried(5, 1)], [waits], 0, now)], [undefined, 5, undefined]);
});

const flow = readFileSync(join(ROOT, ".github/workflows/try.yml"), "utf8").replaceAll(/^ *#.*$/gm, "");
test("the workflow can only read, begins only by hand, and takes nothing that is sent into a command", () => {
  assert.match(flow, /^on:\n {2}workflow_dispatch:\n/m);
  assert.equal(flow.match(/^permissions:\n(?: {2}.*\n)+/m)[0], "permissions:\n  contents: read\n");
  assert.equal(flow.match(/permissions:/g).length, 1);
  assert.doesNotMatch(flow, /secrets\.|: write|\buses:|gh api|statuses|schedule:|pull_request|push:|\bcache\b(?!-mode: none$)/m);
  assert.match(flow, /^cache-mode: none$/m, "a run for main could else write what a later one reads");
  const steps = flow.slice(flow.indexOf("    steps:")), commands = [...steps.matchAll(/^( +)run: (?:\|\n((?:\1 {2}.*\n|\s*\n)+)|(.+))/gm)].map(found => found[2] ?? found[3]);
  assert.equal(commands.length, 3);
  for (const one of commands) assert.doesNotMatch(one, /\$\{\{/);
  assert.deepEqual([...flow.matchAll(/^ +(\w+): \$\{\{ (inputs\.\w+) \}\}$/gm)].map(([, name, input]) => [name, input]), [["COMMIT", "inputs.commit"], ["WHAT", "inputs.what"]]);
  assert.match(flow, /^ {4}if: github\.ref == 'refs\/heads\/main' && contains\(/m);
  // Older scripts read the place from the end of the title, and one that goes first says for what.
  assert.match(flow, /^run-name: "\$\{\{ inputs\.first && format\('Try that goes first for #\{0\}, which', inputs\.first\) \|\| 'Try, which' \}\} is no check, in place \$\{\{ inputs\.place \}\}"$/m);
  assert.match(flow, /^ {6}first:\n.*\n {8}required: false\n {8}type: string\n/m);
  assert.equal(Number(/^ {4}timeout-minutes: (\d+)$/m.exec(flow)[1]), LIMIT);
});

test("there are four places for everybody, and no check shares one", () => {
  assert.match(flow, /^concurrency:\n {2}group: try-\$\{\{ inputs\.place \}\}\n {2}cancel-in-progress: false$/m);
  assert.match(flow, /options: \["1", "2", "3", "4"\]/);
  for (const other of ["github", "check"]) assert.doesNotMatch(readFileSync(join(ROOT, `.github/workflows/${other}.yml`), "utf8"), /try-|try\.mjs|workflow_dispatch/);
});

test("what is played comes from the commit, and who reads the order from main", () => {
  const [, fetch] = /name: Fetch\n[^]*?run: \|\n([^]*?)\n {6}- name/.exec(flow);
  assert(fetch.indexOf('[[ $COMMIT =~ ^[0-9a-f]{40}$ ]] || {') < fetch.indexOf("git init"), "looked at before anything uses it");
  assert.match(fetch, /worktree add --quiet --detach "\$RUNNER_TEMP\/own" "\$GITHUB_SHA"/);
  assert.match(flow, /exec "\$RUNNER_TEMP\/own\/scripts\/github\/ready\.sh" \$room/);
  assert.match(flow, /run: exec mise exec -- node "\$RUNNER_TEMP\/own\/scripts\/try\.mjs" --play/);
});

test("nothing that decides a merge knows of a try", () => {
  for (const name of ["merge.mjs", "what-ran.mjs", "strict.mjs", "github/checks.mjs", "github/parts.mjs", "github/before-job.sh"]) assert.doesNotMatch(readFileSync(join(ROOT, "scripts", name), "utf8"), /\btry\.(mjs|yml)|TRIED \{|no check, in place/, name);
});

let root, repo;
const git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim();
const program = (name, text) => {
  writeFileSync(join(root, "bin", name), text);
  chmodSync(join(root, "bin", name), 0o755);
};
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "orchard-try-")));
  repo = join(root, "repo");
  for (const folder of ["bin", "home", "repo/scripts", "repo/journeys"]) mkdirSync(join(root, folder), { recursive: true });
  cpSync(join(ROOT, "scripts"), join(repo, "scripts"), { recursive: true, filter: from => statSync(from).isDirectory() || from.endsWith(".mjs") });
  writeFileSync(join(repo, "journeys/a.rs"), "");
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "--message", "Before");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** GitHub, as far as try.mjs asks it. Its state is in a file, and `script` may change it at each question. */
function gitHub(file) {
  const fs = process.getBuiltinModule("node:fs"), hub = JSON.parse(fs.readFileSync(file, "utf8")), args = process.argv.slice(2), path = args.find(one => one.startsWith("repos/")), said = [];
  // At once, because a test reads it at any moment.
  const put = () => { fs.writeFileSync(`${file}.new`, JSON.stringify(hub)); fs.renameSync(`${file}.new`, file); };
  hub.asked.push(args.join(" "));
  // So many answers of this kind are bad ones.
  const bad = Object.keys(hub.breaks ?? {}).find(one => path.includes(one) && hub.breaks[one]-- > 0);
  if (bad) { put(); console.error(`gh: ${{ "/logs": "Not Found (HTTP 404)", "/runs/100/jobs": "API rate limit exceeded (HTTP 403)" }[bad] ?? "Bad Gateway (HTTP 502)"}`); process.exit(1); }
  const run = id => hub.runs.find(one => one.id === Number(id));
  const [, id, what] = /\/actions\/runs\/(\d+)(?:\/(\w+))?/.exec(path) ?? [];
  if (/\/git\/commits\//.test(path)) { if (hub.isUnknown) { console.error("gh: Not Found (HTTP 404)"); process.exitCode = 1; } }
  else if (/\/issues\//.test(path)) said.push({ state: path.endsWith("/261") ? "open" : "closed" });
  else if (/dispatches$/.test(path)) {
    const place = args.find(one => one.startsWith("inputs[place]=")).at(-1), id = 100 + hub.runs.length, first = args.find(one => one.startsWith("inputs[first]="))?.slice(14);
    hub.runs.push({ id, status: "in_progress", path: ".github/workflows/try.yml", display_title: `${first ? `Try that goes first for #${first}, which` : "Try, which"} is no check, in place ${place}`, repository: { full_name: "a/b" }, ...hub.next.shift() });
    said.push({ workflow_run_id: id });
  } else if (/\/actions\/runs\?/.test(path)) {
    said.push({ workflow_runs: structuredClone(hub.runs) });
    for (const [at, how] of Object.entries(hub.then.shift() ?? {})) if (run(at)) Object.assign(run(at), how);
  } else if (what === "cancel") Object.assign(run(id), { status: "completed", conclusion: "cancelled" });
  else if (what === "jobs") said.push({ jobs: run(id).jobs ?? [{ id: 9, conclusion: "success", started_at: "2026-12-29T00:00:05Z", steps: [{ name: "Tools", conclusion: "success", started_at: "2026-12-29T00:00:05Z", completed_at: "2026-12-29T00:00:35Z" }] }] });
  else if (/\/logs$/.test(path)) {
    // In the words of 2.86.0 and of 2.108.0.
    const more = "--allow-escape-sequences", isAsked = args.includes(more);
    const no = hub.isOld ? isAsked && `unknown flag: ${more}` : hub.log.includes("\x1b") && !isAsked && `the response contains terminal escape sequences; pass ${more} to output it anyway`;
    if (no) { console.error(no); process.exitCode = 1; } else process.stdout.write(hub.log);
  }
  else said.push(run(id));
  if (said.length > 0) console.log(JSON.stringify(said[0]));
  put();
}
/** Half a minute takes a few milliseconds here. `then` has what changes at GitHub after each look at its runs. */
function tries({ runs = [], next = [], then = [], log = "", ...more }, ...args) {
  const file = join(root, "hub.json");
  writeFileSync(file, JSON.stringify({ runs, next, then, log, asked: [], ...more }));
  program("gh", `#!${process.execPath}\n(${gitHub})(${JSON.stringify(file)});\n`);
  const quick = `data:text/javascript,import timers from "node:timers/promises"; import { syncBuiltinESMExports } from "node:module"; const real = timers.setTimeout; timers.setTimeout = ms => real(ms / 500); syncBuiltinESMExports();`;
  const child = spawn(process.execPath, ["--import", quick, "scripts/try.mjs", ...args], { cwd: repo, env: { ...process.env, HOME: join(root, "home"), PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}` } }), said = [];
  for (const out of [child.stdout, child.stderr]) out.on("data", part => said.push(part));
  const over = new Promise(done => child.on("close", code => done({ code, said: Buffer.concat(said).toString(), asked: JSON.parse(readFileSync(file, "utf8")).asked })));
  return Object.assign(over, { child, hub: () => JSON.parse(readFileSync(file, "utf8")) });
}
const DONE = { status: "completed", conclusion: "success" }, logOf = end => `2026-12-29T00:00:00Z x\n2026-12-29T00:00:00Z TRIED ${JSON.stringify(end)}\n`;

test("a try is started for exactly this commit and says in a few lines what failed", async () => {
  const { code, said, asked } = await tries({ then: [{}, {}, { 100: DONE }], log: logOf({ ...END, passed: 1, failed: 1, code: 1, tests: ["a it_breaks"], why: "left is not right", took: { build: 100, play: 7 } }) }, "journeys/a.rs", "--times", "2");
  assert.equal(code, 1, said);
  const started = asked.find(one => one.includes("dispatches"));
  assert(started.includes(`ref=main`) && started.includes(`inputs[commit]=${git("rev-parse", "HEAD")}`) && started.includes('inputs[what]={"tests":["journeys/a.rs"],"times":2}'), started);
  assert.match(said, /^Tries \w{7}: https:\/\/github\.com\/a\/b\/actions\/runs\/100\nFAILED at \w{7} on a computer of GitHub: 1 of 2\n {2}a it_breaks\n\nleft is not right\n\nIn .*, tools 30 s, build 1\.7 min, play 7 s\. All of it: \S+\/100\.log\n$/);
  assert(!existsSync(join(root, "home/.cache/orchard/tries/door")), "the next one may ask");
});

test("a try waits while two checks need the computers, and goes if one comes back to need them", async () => {
  const wait = [{ ...job("rust:1/2", "queued") }], both = [{ ...check(1), jobs: [job("Build")] }, { ...check(2), jobs: [job("Build")] }];
  const first = await tries({ runs: both, then: [{ 2: DONE }, {}, {}, { 2: { status: "in_progress", jobs: wait } }, {}, { 2: DONE }, {}, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(first.code, 0, first.said);
  assert.match(first.said, /^Waits: 2 checks may want 22 of GitHub's 20 computers\.\nTries .*\nIt lost its place, most likely to a check or to one that goes first, and waits for one again\.\nTries .*\nNothing failed/);
  assert.equal(first.asked.filter(one => one.includes("runs/102/cancel")).length, 1);
  const { stdout } = spawnSync(process.execPath, ["scripts/try.mjs", "--waits"], { cwd: repo, encoding: "utf8", env: { ...process.env, HOME: join(root, "home") } });
  assert.match(stdout, /^Of 1 tries since .* UTC, 1 were put off because running checks may have wanted all 20 computers of GitHub, 0 of them while there was really none left\. Those that began waited \d+ s in the middle and \d+ s at most, all their waits together\. 0 of them never began or still wait\. 1 had to make room for a check, or for one that goes first, after they began\.\n$/);
});

test("one that another try pushed out before it began is started again", async () => {
  const { code, said, asked } = await tries({ next: [{ status: "completed", conclusion: "cancelled", jobs: [] }], then: [{}, {}, {}, {}, {}, { 101: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(code, 0, said);
  assert.equal(asked.filter(one => one.includes("dispatches")).length, 2);
});

test("without its last line a try has no result, and the step that broke is named", async () => {
  const jobs = [{ id: 9, conclusion: "failure", started_at: "2026-12-29T00:00:05Z", steps: [{ name: "Tools", conclusion: "failure", started_at: "2026-12-29T00:00:05Z", completed_at: "2026-12-29T00:00:35Z" }] }];
  const { code, said } = await tries({ then: [{}, {}, { 100: { status: "completed", conclusion: "failure", jobs } }], log: "2026-12-29T00:00:00Z curl: no\n" }, "journeys/a.rs");
  assert.equal(code, 3);
  assert.match(said, /NO RESULT at \w{7} on a computer of GitHub\.\nTools ended with "failure"\.\ncurl: no\n/);
});

test("one that was cut has no result, whatever its last line says, and is not started again", async () => {
  const jobs = [{ id: 9, conclusion: "cancelled", started_at: "2026-12-29T00:00:00Z", completed_at: "2026-12-29T00:20:05Z", steps: [{ name: "Try", conclusion: "cancelled" }] }], cut = { status: "completed", conclusion: "cancelled", jobs };
  // Also beside two checks, where a try can lose its place to one.
  for (const runs of [[], [1, 2].map(id => ({ ...check(id), jobs: [job("rust:1/2")] }))]) {
    const { code, said, asked } = await tries({ runs, then: [{}, {}, { [100 + runs.length]: cut }], log: logOf(END) }, "journeys/a.rs");
    assert.equal(code, 3, said);
    assert.match(said, /NO RESULT at \w{7} on a computer of GitHub\.\nTry ended with "cancelled"\./);
    assert.equal(asked.filter(one => one.includes("dispatches")).length, 1);
  }
});

test("a script makes room with the youngest try, also if that is another one's, and one that lost its place that way starts again", async () => {
  const both = [1, 2].map(id => ({ ...check(id), jobs: [job("rust:1/2")] })), waits = { 2: { jobs: [job("rust:1/2", "queued")] } }, runs2 = { 2: { jobs: [job("rust:1/2")] } };
  // Its own script is gone, and it is younger than the one that begins here.
  const other = { ...tried(900, 4), jobs: [] };
  const first = await tries({ runs: [...both, other], then: [{}, {}, waits, runs2, runs2, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(first.code, 0, first.said);
  assert(first.asked.some(one => one.includes("runs/900/cancel")) && !first.asked.some(one => one.includes("runs/103/cancel")), first.asked.join("\n"));
  const taken = { status: "completed", conclusion: "cancelled", jobs: [{ id: 9, conclusion: "cancelled", started_at: "2026-12-29T00:00:00Z", completed_at: "2026-12-29T00:02:00Z", steps: [{ name: "Try", conclusion: "cancelled" }] }] };
  const second = await tries({ runs: both, then: [{}, {}, {}, { 102: taken }, {}, {}, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(second.code, 0, second.said);
  assert.match(second.said, /It lost its place, most likely to a check or to one that goes first, and waits for one again\./);
});

test("a try begins beside the whole of main, also if a second one waits, and stops no other try for it", async () => {
  const other = { ...tried(900, 4), jobs: [] };
  // Beside 8 that play and 11 that a check may want there is one place, and not if what waits by itself counts too.
  for (const runs of [[main(1), other], [main(1), main(2, "pending"), other], [main(1), { ...check(2), event: "pull_request", jobs: [job("Build")] }]]) {
    const at = 100 + runs.length, { code, said, asked } = await tries({ runs, then: [{}, {}, {}, {}, {}, { [at]: DONE }], log: logOf(END) }, "journeys/a.rs");
    assert.equal(code, 0, said);
    assert.doesNotMatch(said, /Waits:|lost its place/);
    assert(!asked.some(one => one.includes("/cancel")), asked.join("\n"));
    const isAlone = runs[1].event !== "pull_request", later = asked.slice(asked.findIndex(one => one.includes("dispatches")));
    assert.equal(asked.some(one => one.includes("runs/2/jobs")), !isAlone, "one that waits has nothing to say");
    assert.equal(later.some(one => one.includes("runs/1/jobs")), !isAlone, "beside one run alone nobody has to ask again and again");
  }
});

test("beside the whole of main a check that waits still makes room, and no try begins until it has its computers", async () => {
  const jobs = is => [job("Build", "completed"), job("rust:1/2", is)], asks = { ...check(2), event: "pull_request" }, other = { ...tried(900, 4), jobs: [] };
  const { code, said, asked } = await tries({ runs: [main(1), { ...asks, jobs: jobs("queued") }, other], then: [{}, { 2: { jobs: jobs() } }, {}, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(code, 0, said);
  const order = asked.filter(one => /cancel|dispatches/.test(one));
  assert.deepEqual([order.length, order[0].includes("runs/900/cancel"), order[1].includes("dispatches")], [2, true, true], order.join("\n"));
  // One that waits for the run before it, as after a push, lacks no computer either.
  const held = await tries({ runs: [main(1), { ...asks, status: "pending", jobs: [job("Plan", "queued")] }, other], then: [{}, { 2: DONE }, {}, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(held.code, 0, held.said);
  assert(!held.asked.some(one => one.includes("/cancel")), held.asked.join("\n"));
});

test("one that waits makes room for a check too, and takes the place only once that has its computer", async () => {
  const jobs = is => [job("rust:1/2", is)], both = [{ ...check(1), jobs: jobs() }, { ...check(2), jobs: jobs("queued") }], other = { ...tried(900, 4), jobs: [] };
  const { code, said, asked } = await tries({ runs: [...both, other], then: [{}, { 2: { jobs: jobs() } }, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(code, 0, said);
  const order = asked.filter(one => /cancel|dispatches/.test(one));
  assert.deepEqual([order.length, order[0].includes("runs/900/cancel"), order[1].includes("dispatches")], [2, true, true], order.join("\n"));
  assert.match(said, /^Waits: a job of a check waits for a computer\.$/m);
});

test("a try that plays beside the whole of main goes for a check that comes later, and starts again, also if an older script stopped it", async () => {
  const asks = jobs => ({ ...check(2), event: "pull_request", jobs }), waits = { 2: { jobs: [job("Build", "completed"), job("rust:1/2", "queued")] } };
  const first = await tries({ runs: [main(1), asks([job("Build", "completed"), job("rust:1/2")])], then: [{}, {}, waits, {}, { 2: DONE }, {}, {}, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(first.code, 0, first.said);
  assert.equal(first.asked.filter(one => one.includes("runs/102/cancel")).length, 1);
  // An older one takes a second run of main that waits for a check.
  const taken = { status: "completed", conclusion: "cancelled", jobs: [{ id: 9, conclusion: "cancelled", started_at: "2026-12-29T00:00:00Z", completed_at: "2026-12-29T00:00:17Z", steps: [{ name: "Try", conclusion: "cancelled" }] }] };
  const second = await tries({ runs: [main(1), main(2, "pending")], then: [{}, {}, {}, { 102: taken }, {}, {}, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(second.code, 0, second.said);
  assert.match(second.said, /It lost its place, most likely to a check or to one that goes first, and waits for one again\./);
  // With 8 of main, 11 that a check may want and one try there is no place left.
  const third = await tries({ runs: [main(1), asks([job("Build")]), { ...tried(900, 4), jobs: [] }], then: [{}, { 2: DONE }, {}, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(third.code, 0, third.said);
  assert.match(third.said, /^Waits: 1 check and a whole run of main may want 19 of GitHub's 20 computers\.$/m);
});

test("one that goes first begins at once where all others wait, and the try that has to go starts again", async () => {
  // Two checks want all, four tries play, and another script of this computer stands at the door.
  const both = [1, 2].map(id => ({ ...check(id), jobs: [job("Build")] })), full = [1, 2, 3, 4].map(at => ({ ...tried(900 + at, at), jobs: [] })), cache = join(root, "home/.cache/orchard/tries");
  mkdirSync(cache, { recursive: true });
  writeFileSync(join(cache, "door"), `${process.pid} checks`);
  const { code, said, asked } = await tries({ runs: [...both, ...full], then: [{}, {}, { 106: DONE }], log: logOf(END) }, "journeys/a.rs", "--first", "261");
  assert.equal(code, 0, said);
  assert.match(said, /^Place 4 is needed, so the try 904 ends\. It starts again by itself\.\nTries /);
  const order = asked.filter(one => /cancel|dispatches/.test(one));
  assert.deepEqual([order.length, order[0].includes("inputs[place]=4") && order[0].includes("inputs[first]=261"), order[1].includes("runs/904/cancel")], [2, true, true], order.join("\n"));
  assert(existsSync(join(cache, "door")) && !existsSync(join(cache, "door-first")));
  rmSync(join(cache, "door"));
  const { stdout } = spawnSync(process.execPath, ["scripts/try.mjs", "--waits"], { cwd: repo, encoding: "utf8", env: { ...process.env, HOME: join(root, "home") } });
  assert.match(stdout, /^Of 0 tries .* 1 more went first, and waited \d+ s at most\.\n$/);
  // The script of the one that went. It sees for whom, also if that one has ended by then.
  const gone = { status: "completed", conclusion: "cancelled", jobs: [{ id: 9, conclusion: "cancelled", started_at: "2026-12-29T00:00:00Z", completed_at: "2026-12-29T00:02:00Z", steps: [{ name: "Try", conclusion: "cancelled" }] }] };
  for (const other of [first(950, 1), first(950, 1, "completed"), repeat(5)]) {
    const its = await tries({ runs: [{ ...other, id: 950, status: "completed", display_title: "x" }], then: [{}, {}, {}, { 950: other, 101: gone }, {}, {}, {}, {}, { 102: DONE }], log: logOf(END) }, "journeys/a.rs");
    assert.equal(its.code, 0, its.said);
    assert.match(its.said, /It lost its place, most likely to a check or to one that goes first, and waits for one again\./);
  }
  // Somebody stopped this one by hand, and it is not the reason itself.
  const byHand = await tries({ then: [{}, {}, {}, { 100: gone }], log: logOf(END) }, "journeys/a.rs", "--first", "261");
  assert.equal(byHand.code, 3, byHand.said);
  assert.equal(byHand.asked.filter(one => one.includes("dispatches")).length, 1);
});

test("two that go first stand behind each other, and nobody goes first without an open issue for it", async () => {
  const { code, said, asked } = await tries({ runs: [first(50, 2)], then: [{}, { 50: DONE }, {}, {}, { 101: DONE }], log: logOf(END) }, "journeys/a.rs", "--first", "261");
  assert.equal(code, 0, said);
  assert.match(said, /^Waits: a try for #288 goes first already\.\nTries /);
  assert(!asked.some(one => one.includes("/cancel")), asked.join("\n"));
  // One of another computer that asked in the same moment shows only afterwards. The later one stops itself, and no other try.
  const full = [1, 2, 3, 4].map(at => ({ ...tried(at, at), jobs: [] })), late = await tries({ runs: [...full, { ...first(50, 2), status: "completed" }], then: [{ 50: { status: "in_progress" } }, {}, { 50: DONE }, {}, {}, { 106: DONE }], log: logOf(END) }, "journeys/a.rs", "--first", "261");
  assert.equal(late.code, 0, late.said);
  const order = late.asked.filter(one => /cancel|dispatches/.test(one)).map(one => /runs\/(\d+)\/cancel/.exec(one)?.[1] ?? "starts");
  assert.deepEqual(order, ["starts", "105", "starts", "4"]);
  // The earlier one stays, and so does an ordinary try that has its place already.
  for (const [id, ...flag] of [[950, "--first", "261"], [50]]) {
    const stays = await tries({ runs: [{ ...first(id, 2), status: "completed" }], then: [{ [id]: { status: "in_progress" } }, {}, {}, { 101: DONE }], log: logOf(END) }, "journeys/a.rs", ...flag);
    assert.equal(stays.code, 0, stays.said);
    assert.equal(stays.asked.filter(one => /cancel|dispatches/.test(one)).length, 1, stays.asked.join("\n"));
  }
  for (const number of ["288", "0", "x", "26 1", "1/261"]) {
    const no = await tries({}, "journeys/a.rs", "--first", number);
    assert.equal(no.code, 2, no.said);
    assert.match(no.said, /^--first takes the number of the open issue/);
    assert(!no.asked.some(one => one.includes("dispatches")));
  }
});

test("nobody waits for good behind a door that a dead script left", async () => {
  const cache = join(root, "home/.cache/orchard/tries"), old = new Date(Date.now() - 6 * 60_000);
  mkdirSync(cache, { recursive: true });
  // One that was killed before it wrote its number, and one whose number another program has by now.
  for (const text of ["", `${process.pid} checks`]) {
    writeFileSync(join(cache, "door"), text);
    utimesSync(join(cache, "door"), old, old);
    const { code, said } = await tries({ then: [{}, {}, { 100: DONE }], log: logOf(END) }, "journeys/a.rs");
    assert.equal(code, 0, said);
  }
});

test("a few bad answers of GitHub lose no try, and if it stays silent there is no result and no failed test", async () => {
  const good = { then: [{}, {}, { 100: DONE }], log: logOf(END) };
  const some = await tries({ ...good, breaks: { "/actions/runs?": 3, "/logs": 2 } }, "journeys/a.rs");
  assert.equal(some.code, 0, some.said);
  const often = await tries({ ...good, breaks: { "/runs/100/jobs": 12 } }, "journeys/a.rs");
  assert.equal(often.code, 0, `too many questions in an hour: ${often.said}`);
  const lost = await tries({ ...good, breaks: { "/git/commits/": 99 } }, "journeys/a.rs");
  assert.equal(lost.code, 3, "nobody knows whether GitHub has the commit");
  const silent = await tries({ ...good, breaks: { "/logs": 99 } }, "journeys/a.rs");
  assert.equal(silent.code, 3, silent.said);
  assert.match(silent.said, /\nNO RESULT, because this script could not go on: gh: Not Found/);
  assert(silent.asked.some(one => one.includes("runs/100/cancel")), "nobody would read it any more");
  assert(!silent.asked.some(one => one.includes("--allow-escape-sequences")), "a missing log is no refusal");
});

test("a log with colours is read with every gh, one that refuses them and one that knows no switch for them", async () => {
  const green = "2026-12-29T00:00:00Z \x1b[32mgreen\x1b[0m \x9b31mred \x1b]0;title\x07 \x08end\r\n", good = { then: [{}, {}, { 100: DONE }], log: green + logOf(END) };
  for (const isOld of [false, true]) {
    const { code, said, asked } = await tries({ ...good, isOld }, "journeys/a.rs");
    assert.equal(code, 0, said);
    assert.equal(asked.filter(one => one.includes("/logs")).length, isOld ? 1 : 2, "it asks at once, and waits for nothing");
    assert(readFileSync(join(root, "home/.cache/orchard/tries/100.log"), "utf8").startsWith("2026-12-29T00:00:00Z green red  end\r\n"), "nothing in it steers a terminal");
  }
  const { code, said } = await tries({ ...good, log: logOf({ ...END, passed: 0, failed: 1, code: 1, tests: ["a it_\x1b[2Jbreaks"], why: "left\x9b31m\nright\x07" }) }, "journeys/a.rs");
  assert.equal(code, 1, said);
  assert.match(said, /\n {2}a it_breaks\n\nleft\nright\n/);
});

test("whoever stops the script stops its try too, and leaves the door", async () => {
  const one = tries({}, "journeys/a.rs");
  while (!one.hub().asked.some(asked => /runs\/100$/.test(asked))) await new Promise(done => setTimeout(done, 20));
  one.child.kill("SIGTERM");
  const { code, asked } = await one;
  assert.equal(code, 3);
  assert(asked.some(asked => asked.includes("runs/100/cancel")), asked.join("\n"));
  assert(!existsSync(join(root, "home/.cache/orchard/tries/door")));
});

/** What GitHub's computer does with an order. */
function played(what, env = {}) {
  // Without that word, because Node says nothing inside of a test of its own.
  const { NODE_TEST_CONTEXT, ...own } = process.env;
  const { stdout, status } = spawnSync(process.execPath, ["scripts/try.mjs", "--play"], { cwd: repo, encoding: "utf8", env: { ...own, WHAT: JSON.stringify(what), COMMIT: SHA, ...env } });
  return { stdout, status, end: endOf(stdout) };
}
test("a test gets no token and no order from outside, and its own words give the runner none", () => {
  writeFileSync(join(repo, "scripts/a.test.mjs"), `import { test } from "node:test";
test("tells", () => {
  console.log("has " + Object.keys(process.env).filter(name => /^(GITHUB_|GH_|ACTIONS_|RUNNER_|CI$|WHAT$|COMMIT$)/.test(name)).join(" ") + ".");
  console.log('::warning::x\\nTRIED {"is":"tried","passed":9}');
});
test("breaks", () => { throw new Error("left is not right ##[add-mask]x"); });
test("breaks elsewhere", () => { throw new Error("x"); });
`);
  const { stdout, status, end } = played({ tests: ["scripts/a.test.mjs"], times: 2 }, { GITHUB_TOKEN: "secret", GH_TOKEN: "secret", ACTIONS_RUNTIME_TOKEN: "secret", CI: "true" });
  assert.equal(status, 0, "the job itself ended well");
  assert.match(stdout, /has \./);
  assert(!stdout.includes("secret"));
  const [, word] = /^::stop-commands::(\S+)$/m.exec(stdout);
  assert(stdout.indexOf("::stop-commands::") < stdout.indexOf("::warning::") && stdout.lastIndexOf("::warning::") < stdout.indexOf(`\n::${word}::\n`));
  assert(stdout.endsWith(`}\n::${word}::\n`) && stdout.lastIndexOf("##[") > stdout.lastIndexOf("\nTRIED "), "the runner is deaf until all words of a test are out");
  assert.deepEqual([end.passed, end.failed, end.code, end.tests], [2, 4, 1, ["breaks", "breaks elsewhere"]]);
  assert.match(end.why, /left is not right/);
  assert.deepEqual([played({ tests: ["scripts/a.test.mjs tells"] }).end.failed, played({ tests: ["scripts/a.test.mjs tells"] }).end.passed], [0, 1], "only the one with these words");
  // Node counts a file as a test that passed if no name fits.
  const none = played({ tests: ["scripts/a.test.mjs no such words"] }).end, one = played({ tests: ["scripts/a.test.mjs no such words", "scripts/a.test.mjs tells"] }).end;
  assert.deepEqual([none.passed, none.unmet, one.passed, one.unmet], [0, ["scripts/a.test.mjs no such words"], 1, ["scripts/a.test.mjs no such words"]]);
  assert.deepEqual(played({ tests: ["scripts/a.test.mjs"] }).end.unmet, []);
  writeFileSync(join(repo, "scripts/empty.test.mjs"), "");
  for (const what of ["scripts/empty.test.mjs", "scripts/a.test.mjs mjs"]) assert.deepEqual([played({ tests: [what] }).end].map(one => [one.passed, one.unmet])[0], [0, [what]], "the name of a file is no test");
  assert.equal(played({ tests: ["scripts/a.test.mjs;id"] }).end, undefined, "what somebody sent past the script is looked at here too");
});

test("nothing is started for a wrong name, a file that is not there or a commit that GitHub does not have", async () => {
  for (const [hub, args, words] of [[{}, ["journeys/a.rs a;b"], /is no name of a test/], [{}, ["journeys/b.rs"], /journeys\/b\.rs is not in \w{7}\./], [{ isUnknown: true }, ["journeys/a.rs"], /GitHub does not have \w{7}\. Push it first/], [{}, [], /Name 1 to 20/], [{}, ["journeys/a.rs", "--what"], /--what/]]) {
    const { code, said, asked } = await tries(hub, ...args);
    assert.equal(code, 2, said);
    assert.match(said, words);
    assert(!asked.some(one => one.includes("dispatches")));
  }
});
