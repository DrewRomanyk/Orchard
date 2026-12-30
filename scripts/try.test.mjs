// Guards rights: a try counts for no merge, gets no token and no right to write, and turns nothing that is sent along into a command
// node --test scripts/try.test.mjs
// What may be tried on GitHub's computers, when a try has to wait or go, and what is said of it. GitHub is played here.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { askerOf } from "./github/asks.mjs";
import { ofACheck, placesOf, triesOf, WIDEST } from "./places.mjs";
import { commandsOf, endOf, freePlace, LIMIT, makesRoom, readWhat, sayEnd, sayWaits, unmetOf, wants } from "./try.mjs";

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
const repeated = (id, status = "in_progress") => ({ id, status, path: ".github/workflows/repeat.yml", display_title: "Repeat" });
test("a try begins only if every check that runs can still have all that it may want", () => {
  const begins = [job("Plan", "completed"), job("Build"), job("plugins"), job("small")], behind = [job("Build", "completed"), job("small", "completed"), ...[1, 2, 3].map(at => job(`rust:${at}/3`))];
  assert.deepEqual([wants([job("Plan")]), wants([]), wants(begins), wants(behind), wants([job("Plan", "completed"), job("small")])], [18, 18, 18, 3, 1]);
  assert.deepEqual([6, 11, 12, 39, 40, 60].map(places => [ofACheck(places), wants([], ofACheck(places))]), [14, 14, 18, 18, 23, 23].map(many => [many, many]));
  assert.deepEqual(freePlace([], []), { place: "1" });
  assert.deepEqual(freePlace([tried(5, 1), tried(6, 3), tried(7, 2, "completed")], []), { place: "2" });
  assert.deepEqual(freePlace([check(), tried(5, 1), tried(7, 2, "completed")], [begins]), { place: "2" });
  assert.match(freePlace([check(1), check(2)], [begins, begins]).why, /^2 checks may want 36 of GitHub's 20 computers$/);
  // With 18 and 1 wanted there is room for one more, whoever takes it.
  const last = [job("rust:1/2")];
  assert.deepEqual(freePlace([check(1), check(2)], [begins, last]), { place: "1" });
  assert.equal(freePlace([check(1), check(2), tried(5, 1)], [begins, last]).by, "checks");
  assert.deepEqual(freePlace([check(1), check(2), tried(5, 1), tried(6, 2)], [behind, behind]), { place: "3" });
  const all = Array.from({ length: 20 }, (_, at) => job(`rust:${at}/20`));
  assert.deepEqual([freePlace([check(1), check(2)], [begins, begins]).isFull, freePlace([check(1), check(2)], [all, []]).isFull], [false, true], "what they may want, and what they have");
  // As GitHub lists a check that builds nothing.
  const small = is => [["Plan", "completed", "success"], ["lint", is], ["small", "completed", "success"], ["Build", "completed", "skipped"], ["matrix.part", "completed", "skipped"]].map(([name, status, conclusion]) => ({ ...job(name, status), conclusion }));
  assert.deepEqual([wants(small("in_progress")), wants(small("completed"))], [1, 0]);
  assert.match(freePlace([1, 2, 3, 4, 5].map(at => tried(at, at, "queued")), []).why, /^all 5 places/);
  assert.equal(triesOf(placesOf()), 5);
});

test("the variable of the repository says how many places there are, within 6 and 60, and without a number it is 20", () => {
  const said = [["6", 6], ["8", 8], [" 20\n", 20], ["60", 60], ["5", 6], ["0", 6], ["61", 60], ["999999999", 60], ["9".repeat(400), 20], ["", 20], [undefined, 20], [null, 20], ["-7", 20], ["6.5", 20], ["1e1", 20], ["0x10", 20], ["many", 20], ["7; x", 20], ["Infinity", 20]];
  for (const [text, places] of said) assert.equal(placesOf(text), places, String(text));
  assert.deepEqual([6, 12, 19, 20, 23, 24, 60].map(triesOf), [4, 4, 4, 5, 5, 6, 15], "a quarter, and never fewer than four");
});

test("with few places a try begins only where no check wants them, and goes as soon as a job of one waits", () => {
  const now = Date.parse("2026-12-29T00:01:00Z"), free = (runs, checks, ofMain = 0, places = 6) => freePlace(runs, checks, ofMain, now, places), room = (runs, checks, ofMain = 0, places = 6) => makesRoom(runs, checks, ofMain, now, places);
  const begins = [job("Plan")], ends = many => Array.from({ length: many }, (_, at) => job(`rust:${at}/9`)), waits = [...ends(5), job("rust:6/9", "queued")];
  assert.deepEqual(free([], []), { place: "1" });
  assert.deepEqual([free([5, 6, 7].map(at => tried(at, at - 4)), []), free([5, 6, 7, 8].map(at => tried(at, at - 4)), []).why], [{ place: "4" }, "all 4 places for tries are taken"]);
  // Some that began when there were more places.
  assert.equal(free([5, 6, 7, 8].map(at => tried(at, at)), []).by, "tries");
  assert.match(free([check()], [begins]).why, new RegExp(`^1 check may want ${ofACheck(6)} of GitHub's 6 computers$`));
  assert.deepEqual([free([check()], [ends(5)]), free([check()], [ends(6)]).isFull, free([], [], 2), free([check()], [ends(4)], 2).by], [{ place: "1" }, true, { place: "1" }, "checks"]);
  assert.deepEqual([room([tried(5, 1)], [waits]), room([tried(5, 1)], [ends(5)]), room([tried(5, 1)], [], 2)], [5, undefined, undefined], "beside a single check too");
  // With 13 two tries leave 11, and a check whose short jobs still play when its build ends wants more.
  assert.equal(room([tried(5, 1), tried(6, 2)], [[...ends(11), job("rust:5/5", "queued")]], 0, 13), 6);
  // With 60 there are fifteen, one with two digits, and none goes beside a few checks.
  const all = Array.from({ length: 15 }, (_, at) => tried(at + 1, at + 1));
  assert.deepEqual([free(all.slice(0, 13), [begins, begins], 0, 60), free(all, [], 0, 60).why, free(all.slice(0, 5), Array(5).fill(begins), 0, 60).by], [{ place: "14" }, "all 15 places for tries are taken", "checks"]);
  assert.deepEqual([1, 2].map(many => room(all, Array(many).fill(waits), 0, 60)), [undefined, 15]);
  // Somebody set a lower number while ten played. Those that play count and not those that may.
  assert.deepEqual([10, 3, 2].map(many => room(all.slice(0, many), [[...ends(9), job("rust:9/9", "queued")]], 0, 20)), [10, 3, undefined]);
  // A repeat of a test that failed once has a computer too, and nobody stops it. With 19 a check has room beside a try or beside a repeat.
  const queued = [[...ends(13), job("rust:5/5", "queued")]];
  assert.deepEqual([[tried(5, 1)], [tried(5, 1), repeated(9)], [tried(5, 1), repeated(9, "completed")], [repeated(9)]].map(runs => room(runs, queued, 0, 19)), [undefined, 5, undefined, undefined]);
  assert.deepEqual([free([], [begins], 0, 19), free([repeated(9, "completed")], [begins], 0, 19), free([repeated(9)], [begins], 0, 20)], [{ place: "1" }, { place: "1" }, { place: "1" }]);
  assert.deepEqual([free([repeated(9)], [begins], 0, 19), free([repeated(8), repeated(9)], [ends(4)])], [{ by: "checks", isFull: false, why: "1 check and 1 repeat may want 19 of GitHub's 19 computers" }, { by: "checks", isFull: true, why: "1 check and 2 repeats may want 6 of GitHub's 6 computers" }]);
  // A check that was planned with 40 places has up to 23 jobs, also if somebody says 21 since. Here 18 of them play, beside one of main, a repeat and a try.
  const wide = [[...ends(18), job("host:3/3", "queued")]], rest = [tried(5, 1), repeated(9)];
  assert.deepEqual([makesRoom(rest, wide, 1, now, 21), makesRoom(rest, wide, 1, now, 21, WIDEST)], [undefined, 5]);
  assert.deepEqual([freePlace([], [begins], 0, now, 21), freePlace([], [begins], 0, now, 21, WIDEST).why], [{ place: "1" }, "1 check may want 23 of GitHub's 21 computers"]);
  assert.equal(WIDEST, Math.max(...Array.from({ length: 55 }, (_, at) => ofACheck(at + 6))));
  // All four go for a single check, one after the other.
  assert.deepEqual([4, 3, 2, 1].map(many => room([5, 6, 7, 8].slice(0, many).map(at => tried(at, at - 4)), [waits])), [8, 7, 6, 5]);
});

test("each try that checks put off is counted once, also if it stood behind another one or was killed", () => {
  const at = Date.parse("2026-12-29T03:00:00Z"), of = (of, is, seconds) => ({ at, of, is, seconds });
  assert.match(sayWaits([]), /^Nobody tried anything/);
  // 1 waited, 2 stood behind it and was killed, 3 waited only for other tries, and 1 came again as another process.
  const said = sayWaits([of(9, "began", 5), of(1, "asks"), of(2, "asks"), of(1, "put off"), of(2, "put off"), of(2, "full"), of(3, "asks"), of(1, "began", 300), of(1, "made room"), of(1, "began", 900), of(3, "began", 60), of(1, "asks"), of(1, "put off"), of(1, "began", 100)]);
  assert.equal(said, "Of 4 tries since 2026-12-29 03:00 UTC, 3 were put off because running checks may have wanted all computers of GitHub, 1 of them while there was really none left. Those that began waited 1.7 min in the middle and 20.0 min at most, all their waits together. 1 of them never began or still wait. 1 had to make room for a check after they began.");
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
  assert.equal(makesRoom(runs, waits, 0, now), undefined, "beside one check there is room for both, and GitHub is only slow");
  assert.equal(makesRoom([...runs, tried(9, 4)], waits, 0, now), 9, "not for a third one");
  assert.deepEqual([freePlace([check()], waits, 0, now).by, freePlace([check()], waits, 0, now - 50_000).place], ["checks", "1"], "but nothing begins then");
  assert.equal(makesRoom(runs, [...waits, []], 0, now - 50_000), undefined, "it only just came");
  assert.equal(makesRoom(runs, [[job("rust:1/3")], []], 0, now), undefined);
  const gone = seconds => [...runs, { ...tried(8, 4, "completed"), conclusion: "cancelled", updated_at: new Date(now - seconds * 1000).toISOString() }];
  assert.deepEqual([makesRoom(gone(10), [...waits, []], 0, now), makesRoom(gone(90), [...waits, []], 0, now)], [undefined, 6], "one place at a time");
});

/** The whole of `main` as GitHub listed run 52488080662 at 9:24 on 2026-12-29: it holds three parts back by `max-parallel`, one for eight minutes. */
const OF_MAIN = [["Plan", "completed"], ["Build", "completed"], ["pages:2/3"], ["plugins", "queued"], ["lint"], ["small", "completed"], ["pages:1/3"], ["pages:3/3"], ["host"], ["rust:3/5"], ["rust:4/5", "queued"], ["rust:1/5"], ["rust:5/5", "queued"], ["rust:2/5"]].map(one => job(...one));
/** The same run once only one of these still plays. */
const LESS_OF_MAIN = OF_MAIN.filter(one => one.status !== "in_progress" || one.name === "lint");
/** One that waits for the run before it has no job there. */
const main = (id, status = "in_progress") => ({ ...check(id, status), event: "push", jobs: status === "pending" ? [] : OF_MAIN });
test("what the whole of main holds back by itself lacks no computer, and what it has still counts", () => {
  const now = Date.parse("2026-12-29T00:01:00Z"), playing = OF_MAIN.filter(one => one.status === "in_progress").length, begins = [job("Plan", "completed"), job("Build")], waits = [job("rust:1/3", "queued")];
  assert.deepEqual([playing, LESS_OF_MAIN.filter(one => one.status === "in_progress").length], [8, 1]);
  assert.deepEqual(freePlace([], [], playing, now), { place: "1" });
  assert.deepEqual(freePlace([tried(5, 1), tried(6, 2), tried(7, 3)], [], playing, now), { place: "4" });
  // 1 and 18 leave one.
  assert.deepEqual(freePlace([], [begins], 1, now), { place: "1" });
  assert.match(freePlace([tried(5, 1)], [begins], 1, now).why, /^1 check and a whole run of main may want 19 of GitHub's 20 computers$/);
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
  assert.equal(commands.length, 4);
  for (const one of commands) assert.doesNotMatch(one, /\$\{\{/);
  assert.deepEqual([...flow.matchAll(/^ +(\w+): \$\{\{ (inputs\.\w+) \}\}$/gm)].map(([, name, input]) => [name, input]), [["COMMIT", "inputs.commit"], ["WHAT", "inputs.what"], ["PLACE", "inputs.place"]]);
  assert.match(flow, /^ {4}if: github\.ref == 'refs\/heads\/main'$/m);
  assert.equal(Number(/^ {4}timeout-minutes: (\d+)$/m.exec(flow)[1]), LIMIT);
});

test("there are only as many places for everybody as the variable says, and no check shares one", () => {
  assert.match(flow, /^concurrency:\n {2}group: try-\$\{\{ inputs\.place \}\}\n {2}cancel-in-progress: false$/m);
  // GitHub takes any word for a place, so a step refuses all others before the branch can do anything there.
  // It says no word of what was asked for, because the runner could obey it.
  const names = [...flow.matchAll(/^ {6}- name: (.+)$/gm)].map(([, name]) => name);
  assert.deepEqual(names, ["Fetch", "A place that there is", "Tools", "Try"]);
  // Nothing that the branch plays can see the number.
  assert.equal(flow.match(/\bPLACES\b/g).length, 2);
  assert.match(flow, /- name: A place that there is\n {8}env:\n {10}PLACE: \$\{\{ inputs\.place \}\}\n {10}PLACES: \$\{\{ vars\.PLACES \}\}\n {8}run: exec node "\$RUNNER_TEMP\/own\/scripts\/places\.mjs"\n/);
  const no = /^There are \d+ places for tries, and what was asked for is none of them\. If somebody set a lower number of places meanwhile, start it again\.$/, yes = /^$/;
  for (const [place, places, says] of [["0", "20", no], ["6", "20", no], ["5", "6", no], ["16", "1000", no], ["1 ", "20", no], ["01", "20", no], ["", "20", no], [undefined, "20", no], ["6", undefined, no], ["1\n::add-mask::x", "20", no], ["##[add-mask]x", "20", no], ["4", "6", yes], ["5", "20", yes], ["5", undefined, yes], ["5", "many", yes], ["15", "60", yes]]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(ROOT, "scripts/places.mjs")], { encoding: "utf8", env: { ...(place !== undefined && { PLACE: place }), ...(places !== undefined && { PLACES: places }) } }), said = stdout + stderr;
    assert.deepEqual([status, said.split("\n").length], says === no ? [2, 2] : [0, 1], `${place} of ${places}: ${said}`);
    assert.match(said.trim(), says, `${place} of ${places}`);
  }
  for (const other of ["github", "check"]) assert.doesNotMatch(readFileSync(join(ROOT, `.github/workflows/${other}.yml`), "utf8"), /try-|try\.mjs|workflow_dispatch/);
});

test("what is played comes from the commit, and who reads the order from main", () => {
  const [, fetch] = /name: Fetch\n[^]*?run: \|\n([^]*?)\n {6}- name/.exec(flow);
  assert(fetch.indexOf('[[ $COMMIT =~ ^[0-9a-f]{40}$ ]] || {') < fetch.indexOf("git init"), "looked at before anything uses it");
  assert.match(fetch, /worktree add --quiet --detach "\$RUNNER_TEMP\/own" "\$GITHUB_SHA"/);
  assert.match(flow, /exec "\$RUNNER_TEMP\/own\/scripts\/github\/ready\.sh" \$needs/);
  // A page against its stand-in needs only Node, and all else what a check has.
  const chooses = /^ +(case \$WHAT in .* esac)$/m.exec(flow)[1];
  for (const [what, needs] of [["crates/store/src/lib.rs", "room"], ["scripts/try.test.mjs", "room"], ["web/tests/host/a.spec.ts", "room"], ["web/tests/a.spec.ts", "web"], ["web/tests/a.spec.ts web/tests/host/a.spec.ts", "room"]])
    assert.equal(execFileSync("bash", ["-c", `${chooses}; echo $needs`], { env: { ...process.env, WHAT: what }, encoding: "utf8" }).trim(), needs, what);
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
  const known = /^If-None-Match: (.*)$/.exec(args.find(one => one.startsWith("If-None-Match: ")))?.[1], isWhole = args.includes("-i"), left = path.endsWith("/variables/PLACES") ? undefined : hub.left?.length > 1 ? hub.left.shift() : hub.left?.[0];
  // The new hour is counted from the first look with few questions, however slow this computer is.
  if (left <= 500) hub.reset ??= Math.ceil(Date.now() / 1000) + hub.seconds;
  hub.asked.push(args.filter(one => one !== "-i" && one !== "-H" && !one.startsWith("If-None-Match: ")).join(" "));
  // So many answers of this kind are bad ones.
  const bad = Object.keys(hub.breaks ?? {}).find(one => path.includes(one) && hub.breaks[one]-- > 0);
  if (bad) { put(); console.error(`gh: ${bad === "/logs" ? "Not Found (HTTP 404)" : bad.endsWith("/jobs") ? "API rate limit exceeded (HTTP 403)" : hub.words ?? "Bad Gateway (HTTP 502)"}`); process.exit(1); }
  const run = id => hub.runs.find(one => one.id === Number(id)), isUnset = path.endsWith("/variables/PLACES") && [hub.places].flat()[0] == null;
  const [, id, what] = /\/actions\/runs\/(\d+)(?:\/(\w+))?/.exec(path) ?? [];
  if (isUnset) { console.error("gh: Not Found (HTTP 404)"); process.exitCode = 1; }
  else if (path.endsWith("/variables/PLACES")) said.push({ name: "PLACES", value: [hub.places].flat().at(0), updated_at: hub.changed ?? "2026-01-01T00:00:00Z" }), hub.places.length > 1 && Array.isArray(hub.places) && hub.places.shift();
  else if (/\/git\/commits\//.test(path)) { if (hub.isUnknown) { console.error("gh: Not Found (HTTP 404)"); process.exitCode = 1; } }
  else if (/dispatches$/.test(path)) {
    const place = args.find(one => one.startsWith("inputs[place]=")).slice("inputs[place]=".length), id = 100 + hub.runs.length;
    hub.runs.push({ id, status: "in_progress", path: ".github/workflows/try.yml", display_title: `Try, which is no check, in place ${place}`, repository: { full_name: "a/b" }, ...hub.next.shift() });
    if (!hub.isMute) said.push({ workflow_run_id: id });
    // The order arrived, and its answer got lost.
    if (hub.lost-- > 0) { put(); console.error("gh: Bad Gateway (HTTP 502)"); process.exit(1); }
  } else if (/\/actions\/runs\?/.test(path)) {
    said.push({ workflow_runs: structuredClone(hub.runs) });
    // What is about a run that nobody has started yet comes once it is there.
    if (Object.keys(hub.then[0] ?? {}).every(run)) for (const [at, how] of Object.entries(hub.then.shift() ?? {})) Object.assign(run(at), how);
  } else if (what === "cancel") Object.assign(run(id), { status: "completed", conclusion: "cancelled" });
  else if (what === "jobs") said.push({ jobs: run(id).jobs ?? [{ id: 9, conclusion: "success", started_at: "2026-12-29T00:00:05Z", steps: [{ name: "Tools", conclusion: "success", started_at: "2026-12-29T00:00:05Z", completed_at: "2026-12-29T00:00:35Z" }] }] });
  else if (/\/logs$/.test(path)) {
    // In the words of 2.86.0 and of 2.108.0.
    const more = "--allow-escape-sequences", isAsked = args.includes(more);
    const no = hub.isOld ? isAsked && `unknown flag: ${more}` : hub.log.includes("\x1b") && !isAsked && `the response contains terminal escape sequences; pass ${more} to output it anyway`;
    if (no) { console.error(no); process.exitCode = 1; } else process.stdout.write(hub.log);
  }
  else said.push(run(id));
  const text = said.length > 0 ? JSON.stringify(said[0]) : "", tag = `"${process.getBuiltinModule("node:crypto").createHash("sha256").update(text).digest("hex")}"`, isSame = known === tag;
  if (isWhole && !process.exitCode) {
    // As gh 2.108.0 writes it, which ends with 1 if nothing changed.
    console.log(`HTTP/2.0 ${isSame ? "304 Not Modified" : "200 OK"}\r\nEtag: ${tag}\r\n${left === undefined ? "" : `X-Ratelimit-Limit: 5000\r\nX-Ratelimit-Remaining: ${left}\r\nX-Ratelimit-Reset: ${hub.reset ?? Math.ceil(Date.now() / 1000) + 3600}\r\nX-Ratelimit-Resource: core\r\n`}\r`);
    if (isSame) { (hub.free ??= []).push(path); console.error("gh: HTTP 304"); process.exitCode = 1; }
  }
  if (text && !isSame) console.log(text);
  put();
}
/** Half a minute takes a few milliseconds here, and none by the clock, or as many as `hours` says. `then` has what changes at GitHub after each look at its runs. */
function tries({ runs = [], next = [], then = [], log = "", hours = 0, ...more }, ...args) {
  const file = join(root, "hub.json");
  writeFileSync(file, JSON.stringify({ runs, next, then, log, asked: [], ...more }));
  program("gh", `#!${process.execPath}\n(${gitHub})(${JSON.stringify(file)});\n`);
  writeFileSync(join(root, "pauses"), "");
  const quick = `data:text/javascript,import timers from "node:timers/promises"; import { appendFileSync } from "node:fs"; import { syncBuiltinESMExports } from "node:module"; const real = timers.setTimeout, now = Date.now; let passed = 0; Date.now = () => now() + passed; timers.setTimeout = (ms) => { passed += ${hours} * 3_600_000; appendFileSync(${JSON.stringify(join(root, "pauses"))}, ms + " "); return real(ms / 500); }; syncBuiltinESMExports();`;
  const child = spawn(process.execPath, ["--import", quick, "scripts/try.mjs", ...args], { cwd: repo, env: { ...process.env, HOME: join(root, "home"), PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}` } }), said = [];
  for (const out of [child.stdout, child.stderr]) out.on("data", part => said.push(part));
  const over = new Promise(done => child.on("close", code => done({ code, said: Buffer.concat(said).toString(), asked: JSON.parse(readFileSync(file, "utf8")).asked })));
  return Object.assign(over, { child, hub: () => JSON.parse(readFileSync(file, "utf8")) });
}
const finished = async one => ({ ...await one, hub: one.hub() });
const BEFORE = "2026-12-29T01:00:00Z", CHANGED = "2026-12-29T02:00:00Z", AFTER = "2026-12-29T03:00:00Z";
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
  const first = await tries({ runs: both, then: [{ 2: DONE }, {}, {}, { 2: { status: "in_progress", jobs: wait } }, {}, {}, {}, { 2: DONE }, {}, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(first.code, 0, first.said);
  assert.match(first.said, /^Waits: 2 checks may want 36 of GitHub's 20 computers\.\nTries .*\nIt lost its place, most likely to a check, and waits for one again\.\nTries .*\nNothing failed/);
  assert.equal(first.asked.filter(one => one.includes("runs/102/cancel")).length, 1);
  const { stdout } = spawnSync(process.execPath, ["scripts/try.mjs", "--waits"], { cwd: repo, encoding: "utf8", env: { ...process.env, HOME: join(root, "home") } });
  assert.match(stdout, /^Of 1 tries since .* UTC, 1 were put off because running checks may have wanted all computers of GitHub, 0 of them while there was really none left\. Those that began waited \d+ s in the middle and \d+ s at most, all their waits together\. 0 of them never began or still wait\. 1 had to make room for a check after they began\.\n$/);
});

test("a try goes by the variable of the repository, and asks for it once", async () => {
  const one = [{ ...check(1), jobs: [job("Build")] }], then = [{ 1: DONE }, {}, {}, {}, { 101: DONE }], asks = ({ asked }) => asked.filter(one => one.endsWith("/actions/variables/PLACES")).length;
  const few = await tries({ runs: one, then, log: logOf(END), places: "6" }, "journeys/a.rs");
  assert.equal(few.code, 0, few.said);
  assert.match(few.said, /^Waits: 1 check may want 14 of GitHub's 6 computers\.\nTries /);
  assert.equal(asks(few), 1);
  // The next script of this computer hears it from the first one. After that nobody set it, and then there are 20.
  const next = await tries({ runs: one, then, log: logOf(END), places: "60" }, "journeys/a.rs");
  assert.match(next.said, /^Waits: 1 check may want 14 of GitHub's 6 computers\.$/m);
  assert.equal(asks(next), 0);
  rmSync(join(root, "home/.cache/orchard/tries/asked"), { recursive: true });
  const none = await tries({ runs: one, then: [{}, {}, {}, { 101: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(none.code, 0, none.said);
  assert.match(none.said, /^Tries /);
  assert.equal(asks(none), 1);
  // The number changes by itself, so whoever waits long asks again.
  rmSync(join(root, "home/.cache/orchard/tries/asked"), { recursive: true });
  const later = await tries({ runs: one, then: [...Array(6).fill({}), { 1: DONE }, { 101: DONE }], log: logOf(END), places: ["6", "60"], hours: 1 }, "journeys/a.rs");
  assert.equal(later.code, 0, later.said);
  assert.match(later.said, /^Waits: .* GitHub's 6 computers\.\nTries /);
  assert.equal(asks(later) > 1, true, "asked only once");
});

test("a try that began with more places goes for a check, also beside a repeat or a check from before", async () => {
  const waits = { status: "in_progress", conclusion: null, jobs: [job("rust:1/2", "queued")] };
  // There were many places when it began, so that more of them play than now may. The other script stops it at the moment when the check comes.
  // And if a repeat has the computer that would do for both.
  const ended = { status: "completed", conclusion: "cancelled", jobs: [{ steps: [{ name: "Try" }], started_at: "2026-12-29T00:00:05Z", completed_at: "2026-12-29T00:01:05Z" }] };
  const stops = () => ({ 1: waits }), isStopped = id => ({ 1: { ...waits, jobs: [job("Build")] }, [id]: ended });
  // And if the check was planned with another number of places, also if somebody removed the variable since.
  for (const [many, places, comes, more = [], changed] of [[9, "24", stops], [6, "24", isStopped], [0, "19", stops, [repeated(30)]], [0, "23", isStopped, [repeated(30)]], [0, "20", stops, [], CHANGED], [0, "24", isStopped, [], CHANGED], [0, null, stops]]) {
    const others = [...Array.from({ length: many }, (_, at) => tried(at + 10, at + 1)), ...more], id = 101 + others.length;
    const then = [{}, {}, {}, comes(id), {}, {}, {}, {}, Object.fromEntries([1, ...others.map(one => one.id)].map(id => [id, DONE])), {}, {}, {}, { [id + 1]: DONE }];
    rmSync(join(root, "home/.cache/orchard/tries/asked"), { recursive: true, force: true });
    const fewer = await tries({ changed, runs: [{ ...check(1, "completed"), created_at: BEFORE }, ...others], then, log: logOf(END), places: ["60", places], hours: 1 }, "journeys/a.rs");
    assert.equal(fewer.code, 0, fewer.said);
    assert.match(fewer.said, /\nIt lost its place, most likely to a check, and waits for one again\.\n/);
    assert(fewer.asked.some(one => one.includes(`inputs[place]=${many + 1}`)), "a place can have two digits");
    const gone = fewer.asked.filter(one => one.includes("/cancel")).map(one => Number(/runs\/(\d+)/.exec(one)[1]));
    assert.deepEqual([gone[0], gone.includes(30), new Set(gone).size], [comes === stops ? id : undefined, false, gone.length], "itself first, each once, and never the repeat");
  }
});

test("a try waits beside a check that can have been planned with more places than there are now", async () => {
  // Without the variable nobody can say since when, so any check can be such a one.
  for (const [created_at, begins, places = "21"] of [[BEFORE, /^Waits: 1 check may want 23 of GitHub's 21 computers\.\nTries /], [AFTER, /^Tries /], [AFTER, /^Waits: 1 check may want 23 of GitHub's 20 computers\.\nTries /, null]]) {
    rmSync(join(root, "home/.cache/orchard/tries/asked"), { recursive: true, force: true });
    const { code, said } = await tries({ runs: [{ ...check(1), created_at, jobs: [job("Build")] }], then: [{}, {}, { 1: DONE }, {}, { 101: DONE }], log: logOf(END), places, changed: CHANGED }, "journeys/a.rs");
    assert.equal(code, 0, said);
    assert.match(said, begins);
  }
});

test("whoever may not read the variable goes by 20, and one with no questions left does not", async () => {
  const one = [{ ...check(1), jobs: [job("Build")] }], then = [{}, {}, { 1: DONE }, {}, { 101: DONE }];
  for (const [words, begins] of [["Resource not accessible by personal access token (HTTP 403)", /^Tries /], ["API rate limit exceeded for user ID 1. (HTTP 403)", /^GitHub takes no more questions .*\nWaits: 1 check may want 14 of GitHub's 6 computers\.\nTries /], ["Bad Gateway (HTTP 502)", /^Waits: 1 check may want 14 of GitHub's 6 computers\.\nTries /]]) {
    rmSync(join(root, "home/.cache/orchard/tries/asked"), { recursive: true, force: true });
    const { code, said } = await tries({ runs: one, then, log: logOf(END), places: "6", breaks: { "/variables/PLACES": 1 }, words }, "journeys/a.rs");
    assert.equal(code, 0, said);
    assert.match(said, begins, words);
  }
});

test("with few places a single check gets the computer of a try, and an answer that did not come is no missing number", async () => {
  const waits = { status: "in_progress", conclusion: null, jobs: [job("rust:1/2", "queued")] };
  // With 16 a check of 18 is too many as well.
  for (const places of ["6", "16"]) {
    const { code, said, asked } = await tries({ runs: [check(1, "completed")], then: [{}, {}, {}, { 1: waits }, {}, {}, {}, { 1: DONE }, {}, {}, {}, { 102: DONE }], log: logOf(END), places, breaks: { "/variables/PLACES": 1 } }, "journeys/a.rs");
    assert.equal(code, 0, said);
    assert.match(said, /^Tries .*\nIt lost its place, most likely to a check, and waits for one again\.\n(?:Waits: .*\n)?Tries .*\nNothing failed/);
    assert.equal(asked.filter(one => one.includes("runs/101/cancel")).length, 1);
    assert.equal(asked.filter(one => one.endsWith("/actions/variables/PLACES")).length, 2);
    rmSync(join(root, "home/.cache/orchard/tries/asked"), { recursive: true });
  }
  // Also if the script of somebody else stopped it. With 20 one check of 18 and all five tries are too many.
  const other = await tries({ runs: [check(1, "completed")], then: [{}, {}, {}, { 1: { ...waits, jobs: [job("Build")] } }, {}, { 101: { status: "completed", conclusion: "cancelled", jobs: [{ steps: [{ name: "Try" }], started_at: "2026-12-29T00:00:05Z", completed_at: "2026-12-29T00:01:05Z" }] } }, { 1: DONE }, {}, {}, {}, { 102: DONE }], log: logOf(END), places: "20" }, "journeys/a.rs");
  assert.equal(other.code, 0, other.said);
  assert.match(other.said, /\nIt lost its place, most likely to a check, and waits for one again\.\n/);
  assert.equal(other.asked.filter(one => one.includes("/cancel")).length, 0);
  // Whoever waits for a place stops one too, because the script of that one can be gone.
  rmSync(join(root, "home/.cache/orchard/tries/asked"), { recursive: true });
  const waiting = await tries({ runs: [{ ...check(1), jobs: waits.jobs }, tried(900, 1)], then: [{}, { 1: DONE, 900: DONE }, {}, {}, {}, { 102: DONE }], log: logOf(END), places: "6" }, "journeys/a.rs");
  assert.equal(waiting.code, 0, waiting.said);
  assert.equal(waiting.asked.filter(one => one.includes("runs/900/cancel")).length, 1);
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
  const first = await tries({ runs: [...both, other], then: [{}, {}, waits, {}, {}, runs2, runs2, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(first.code, 0, first.said);
  assert(first.asked.some(one => one.includes("runs/900/cancel")) && !first.asked.some(one => one.includes("runs/103/cancel")), first.asked.join("\n"));
  const taken = { status: "completed", conclusion: "cancelled", jobs: [{ id: 9, conclusion: "cancelled", started_at: "2026-12-29T00:00:00Z", completed_at: "2026-12-29T00:02:00Z", steps: [{ name: "Try", conclusion: "cancelled" }] }] };
  const second = await tries({ runs: both, then: [{}, {}, {}, { 102: taken }, {}, {}, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(second.code, 0, second.said);
  assert.match(second.said, /It lost its place, most likely to a check, and waits for one again\./);
});

test("a try begins beside the whole of main, also if a second one waits, and stops no other try for it", async () => {
  const other = { ...tried(900, 4), jobs: [] };
  // Beside 1 that plays and 18 that a check may want there is one place, and not if what waits by itself counts too.
  for (const runs of [[main(1), other], [main(1), main(2, "pending"), other], [{ ...main(1), jobs: LESS_OF_MAIN }, { ...check(2), event: "pull_request", jobs: [job("Build")] }]]) {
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
  const first = await tries({ runs: [main(1), asks([job("Build", "completed"), job("rust:1/2")])], then: [{}, {}, waits, {}, {}, {}, { 2: DONE }, {}, {}, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(first.code, 0, first.said);
  assert.equal(first.asked.filter(one => one.includes("runs/102/cancel")).length, 1);
  // An older one takes a second run of main that waits for a check.
  const taken = { status: "completed", conclusion: "cancelled", jobs: [{ id: 9, conclusion: "cancelled", started_at: "2026-12-29T00:00:00Z", completed_at: "2026-12-29T00:00:17Z", steps: [{ name: "Try", conclusion: "cancelled" }] }] };
  const second = await tries({ runs: [main(1), main(2, "pending")], then: [{}, {}, {}, { 102: taken }, {}, {}, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(second.code, 0, second.said);
  assert.match(second.said, /It lost its place, most likely to a check, and waits for one again\./);
  // With 1 of main, 18 that a check may want and one try there is no place left.
  const third = await tries({ runs: [{ ...main(1), jobs: LESS_OF_MAIN }, asks([job("Build")]), { ...tried(900, 4), jobs: [] }], then: [{}, { 2: DONE }, {}, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(third.code, 0, third.said);
  assert.match(third.said, /^Waits: 1 check and a whole run of main may want 19 of GitHub's 20 computers\.$/m);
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

/** So many questions are left at each answer, and a new hour begins so many seconds after there are few. */
const few = (seconds, ...left) => ({ left, seconds });
const UNTIL = /^Only 400 questions to GitHub are left for everybody in this hour, and those are for whoever merges\. This asks again at \d\d:\d\d\.$/m;

const LIST = "repos/{owner}/{repo}/actions/runs?per_page=100&exclude_pull_requests=true";
/** What another script of this computer asked just now. */
const hears = (path, said, whose) => askerOf(() => `HTTP/2.0 200 OK\r\n\r\n${JSON.stringify(said)}`, join(root, "home/.cache/orchard/tries/asked"), whose).get(path);

test("nobody begins by what another script heard, however new that is", async () => {
  hears(LIST, { workflow_runs: [] });
  const { code, said } = await tries({ runs: [1, 2].map(id => ({ ...check(id), jobs: [job("Build")] })), then: [{ 2: DONE }, {}, {}, {}, { 102: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(code, 0, said);
  assert.match(said, /^Waits: 2 checks may want 36 of GitHub's 20 computers\.$/m);
});

test("whoever only waits for an end hears it from another script, and asks nothing for that", async () => {
  // GitHub itself never says it here.
  const one = tries({ next: [{ jobs: [{ id: 9, conclusion: "success", started_at: "2026-12-29T00:00:05Z", steps: [{ name: "Try", conclusion: "success" }] }] }], then: Array(400).fill({}), log: logOf(END) }, "journeys/a.rs"), over = one.then(() => true);
  let ends;
  do {
    if (existsSync(join(root, "home/.cache/orchard/tries/asked"))) hears(LIST, { workflow_runs: [{ ...tried(100, 1), ...DONE, repository: { full_name: "a/b" } }] });
    ends = await Promise.race([over, new Promise(done => setTimeout(done, 5))]);
  } while (!ends);
  const { code, said } = await one;
  assert.equal(code, 0, said);
  assert.equal(one.hub().runs[0].status, "in_progress");
});

test("no try is stopped by a look that is over, only by one that finds the same a moment later", async () => {
  const jobs = is => [job("rust:1/2", is)], { code, said, asked } = await tries({ runs: [1, 2].map(id => ({ ...check(id), jobs: jobs() })), then: [{}, {}, { 2: { jobs: jobs("queued") } }, { 2: { jobs: jobs() } }, {}, { 102: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(code, 0, said);
  assert(!asked.some(one => one.includes("/cancel")), asked.join("\n"));
});

test("a refused order is not sent again before a new look, because somebody else can have the place by then", async () => {
  const { code, said, asked } = await tries({ breaks: { dispatches: 1 }, then: [{}, {}, {}, { 100: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(code, 0, said);
  const [first, second] = asked.flatMap((one, at) => one.includes("dispatches") ? [at] : []);
  assert(asked.slice(first, second).some(one => one.includes("/actions/runs?")), asked.join("\n"));
});

const placesIn = asked => asked.filter(one => one.includes("dispatches")).map(one => /inputs\[place\]=(\d+)/.exec(one)[1]);
test("an order whose answer was lost goes to the same place again, where GitHub lets only one play", async () => {
  const lost = await tries({ lost: 1, then: [{}, {}, {}, { 100: DONE }, { 101: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(lost.code, 0, lost.said);
  assert.deepEqual(placesIn(lost.asked), ["1", "1"]);
  // Another one that took a place does not count as the lost one.
  const beside = await tries({ lost: 1, runs: [1, 2, 3].map(place => tried(900 + place, place)), then: [{}, {}, {}, { 103: DONE }, { 104: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(beside.code, 0, beside.said);
  assert.deepEqual(placesIn(beside.asked), ["4", "4"]);
  const mute = await tries({ isMute: true, log: logOf(END) }, "journeys/a.rs");
  assert.deepEqual([mute.code, placesIn(mute.asked)], [3, ["1"]], mute.said);
  assert.match(mute.said, /GitHub took the order and does not say which run it is/);
});

test("a pause in the middle of a look begins it again, before anybody takes a place or stops a try", async () => {
  // Place 1 was free when it asked who runs, and no more once GitHub said what the check needs.
  const begins = await tries({ breaks: { "/runs/1/jobs": 1 }, runs: [{ ...check(1), jobs: [job("Build")] }, tried(900, 1, "completed")], then: [{ 900: { status: "in_progress" } }, {}, {}, { 102: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(begins.code, 0, begins.said);
  assert.deepEqual(placesIn(begins.asked), ["2"]);
  // A job of the first check lacked a computer, and has it once GitHub says what the second one needs.
  const both = [1, 2].map(id => ({ ...check(id), jobs: [job("rust:1/2", id === 1 ? "queued" : "in_progress")] }));
  const stops = await tries({ breaks: { "/runs/2/jobs": 1 }, runs: [...both, { ...tried(900, 4), jobs: [] }], then: [{ 1: { jobs: [job("rust:1/2")] } }, {}, {}, { 103: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(stops.code, 0, stops.said);
  assert(!stops.asked.some(one => one.includes("/cancel")), stops.asked.join("\n"));
});

test("how a try ended is asked at GitHub, whatever another script heard", async () => {
  const path = "repos/{owner}/{repo}/actions/runs/100/jobs", of = (conclusion, more) => ({ id: 9, conclusion, started_at: "2026-12-29T00:00:00Z", completed_at: "2026-12-29T00:02:00Z", steps: [{ name: "Try", conclusion }], ...more });
  hears(path, { jobs: [of("failure")] });
  const good = await tries({ then: [{}, {}, { 100: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(good.code, 0, good.said);
  // The other one says that it never began, so it would begin once more. GitHub says that its time was over.
  hears(path, { jobs: [] });
  const cut = await tries({ then: [{}, {}, { 100: { status: "completed", conclusion: "cancelled", jobs: [of("cancelled", { completed_at: "2026-12-29T00:20:05Z" })] } }], log: logOf(END) }, "journeys/a.rs");
  assert.deepEqual([cut.code, placesIn(cut.asked).length], [3, 1], cut.said);
});

test("a copy of another repository is not heard", async () => {
  git("remote", "add", "origin", "https://github.com/a/b.git");
  const { code, said } = await tries({ then: [{}, {}, { 100: DONE }], log: logOf(END) }, "journeys/a.rs"), folder = join(root, "home/.cache/orchard/tries/asked");
  assert.equal(code, 0, said);
  const whose = readdirSync(folder).map(name => JSON.parse(readFileSync(join(folder, name), "utf8")).whose);
  assert.deepEqual([...new Set(whose)], ["https://github.com/a/b.git"]);
});

test("whoever waits for a place looks less often if few questions are left", async () => {
  const runs = [1, 2].map(id => ({ ...check(id), jobs: [job("Build")] })), { code, said } = await tries({ ...few(3600, 950), left: [950], runs, then: [{ 2: DONE }, {}, {}, {}, { 102: DONE }], log: logOf(END) }, "journeys/a.rs");
  assert.equal(code, 0, said);
  const [first] = readFileSync(join(root, "pauses"), "utf8").match(/^(30000 )+/);
  assert.equal(first.split(" ").filter(Boolean).length % 4, 0, "two minutes each time");
});

test("a look at what did not change costs no question", async () => {
  const { code, said, hub } = await finished(tries({ then: [{}, {}, {}, {}, {}, { 100: DONE }], log: logOf(END) }, "journeys/a.rs"));
  assert.equal(code, 0, said);
  const looks = hub.asked.filter(one => one.includes("/actions/runs?")).length;
  assert(looks >= 6 && hub.free.filter(one => one.includes("/actions/runs?")).length >= looks - 3, `${looks}: ${hub.free.join("\n")}`);
});

test("with few questions left no try begins before there are new ones, and it keeps its place at the door", async () => {
  const door = join(root, "home/.cache/orchard/tries/door"), one = tries({ ...few(6, 400, 400, 5000), then: [{}, {}, { 100: DONE }], log: logOf(END) }, "journeys/a.rs");
  // It opens the door first and then writes its number.
  while (!existsSync(door) || readFileSync(door, "utf8") === "") await new Promise(done => setTimeout(done, 5));
  const old = new Date(Date.now() - 6 * 60_000);
  utimesSync(door, old, old);
  while (statSync(door).mtimeMs < old.getTime() + 60_000) await new Promise(done => setTimeout(done, 5));
  assert(Date.now() < one.hub().reset * 1000, "it still waits, and says that it lives");
  assert.deepEqual(one.hub().asked.length, 1, "only whether GitHub has the commit");
  const { code, said } = await one;
  assert.equal(code, 0, said);
  assert(Date.now() >= one.hub().reset * 1000);
  assert.match(said, UNTIL);
});

test("with few questions left a try that plays is not looked at before there are new ones", async () => {
  const one = tries({ ...few(2, 5000, 5000, 5000, 5000, 5000, 400), log: logOf(END), then: [{}, {}, {}, { 100: DONE }] }, "journeys/a.rs"), { code, said } = await one;
  assert.equal(code, 0, said);
  assert(Date.now() >= one.hub().reset * 1000, said);
  assert.match(said, UNTIL);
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
