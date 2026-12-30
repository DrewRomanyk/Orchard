// Guards rights: what may merge after a guarding test failed once
// node --test scripts/failed-once.test.mjs
// The rule of failed-once.mjs with played answers of GitHub, and what repeats a test at rest. merge.test.mjs has both joined with merge.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { endsOf, failuresIn, hasNameless, hasPassed, howItEnded, isNamed, screensOf, isGuarding, readKey, lookAt, saysCause, STEPS, TIMES, titleOf, unremembered, whatCloses } from "./failed-once.mjs";
import { hasFailed, MOST, roundOf, wrongWith } from "./repeat-at-rest.mjs";
import { AT_GITHUB, AT_OWNERS } from "./what-ran.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FILE = "journeys/one-tap.rs", NAME = "it_counts_once", KEY = `${FILE} › ${NAME}`, STEP = "Rust: the tests";
const record = (commit, more = {}) => ({ commit, file: FILE, name: NAME, step: STEP, by: AT_GITHUB, said: `---- one-tap ${NAME} stdout ----\nit broke`, ...more });
const LINE = `passed  ${STEP}  one-tap ${NAME}`;
const at = minute => new Date(Date.UTC(2026, 11, 29, 0, minute)).toISOString();
const status = (context, state, minute = 10) => ({ context, state, description: state === "success" ? "Passed the whole: 5 tests" : "Red by chance only: 1 test passed in all tries", created_at: at(minute) });
const run = (number, is = "passed", { minute = 20 + number, commit = "b", ...more } = {}) => ({ run_number: number, is, isOurs: true, created_at: at(minute), display_title: titleOf({ commit, key: KEY }), html_url: `run/${number}`, ...more });
/** One failure at `b`, repeated at rest. The commits are a, b, c, and so on, in the order of `main`. */
const hub = (more = {}) => ({
  unread: () => [], reals: () => [], isEnded: () => false, isOver: (older, later) => !later, isNamedIn: () => false, triesOf: () => [at(10)], isAbout: () => true, failures: () => [record("b")], toldOnly: () => [], remembered: () => [], earlier: () => [], causesOf: () => [], hasPassedSince: () => false, isBefore: (one, other) => one <= other,
  statusesOf: () => [status(AT_GITHUB, "failure")], repeats: () => [run(1)], howItEnded: one => one.is, ...more,
});
/** One that failed again when a check tried it. */
const real = (commit, more = {}) => ({ commit, key: KEY, name: NAME, file: FILE, ...more });
const why = more => whatCloses(hub(more)).map(one => `${one.key} at ${one.at}: ${one.why}`).join("\n");

test("one failure by chance closes at once, and only 20 passes at rest open merging again", () => {
  assert.equal(why(), "");
  assert.equal(why({ failures: () => [] }), "");
  assert.equal(why({ repeats: () => [] }), `${KEY} at b: it has to pass 20 times at rest first. The whole run starts that by itself, some seconds after it ended. If no repeat of it runs then, this starts one: node scripts/repeat-at-rest.mjs b "${KEY}"`);
  assert.equal(why({ repeats: () => [run(1, "runs")] }), `${KEY} at b: it is being repeated now: run/1`, "also while the 20 play");
  // A green result after it repeats nothing at rest, whoever has it.
  for (const context of [AT_GITHUB, AT_OWNERS]) assert.match(why({ repeats: () => [], statusesOf: () => [status(context, "success", 15), status(AT_GITHUB, "failure")] }), /has to pass 20 times at rest first/, context);
  assert.match(why({ statusesOf: () => [status(AT_OWNERS, "failure")] }), /has to pass 20 times/, "nobody knows since when it has to be repeated");
  for (const how of ["whole file", "test alone"]) assert.equal(why({ repeats: () => [run(1, "passed", { display_title: `Repeat at b, ${how}: ${KEY}` })] }), "", "as the first ones were called");
  for (const more of [{}, { failures: () => [] }]) assert.match(why({ repeats: () => undefined, ...more }), /GitHub does not say how the repeats at rest ended/);
});

test("one failure at rest closes, whatever came before it or after it, and nothing hides one", () => {
  for (const [name, runs, says] of [
    ["a later pass", [run(2), run(1, "failed")], /failed again when it was repeated at rest: run\/1/],
    ["an earlier pass", [run(2, "failed"), run(1)], /failed again/],
    ["before it failed in the whole run", [run(2), run(1, "failed", { minute: 1 })], /failed again/],
    ["one with the title of the first ones", [run(2), run(1, "failed", { display_title: `Repeat at b, test alone: ${KEY}` })], /failed again/],
    ["nobody knows how one ended", [run(2), run(1, "unknown")], /nobody can say how a repeat ended that was stopped: run\/1/],
    ["it still runs", [run(1, "runs")], /: it is being repeated now: run\/1/],
    ["it never played", [run(1, "not played")], /: it has to pass 20 times/],
    ["a pass from before the failure", [run(1, "passed", { minute: 1 })], /it has to pass 20 times/],
    ["of another commit", [run(1, "passed", { commit: "a" })], /it has to pass 20 times/],
    ["at another commit", [run(2), run(1, "failed", { commit: "c" })], /at c: it failed at 2 commits/],
    ["at another commit, and nobody knows how", [run(2), run(1, "unknown", { commit: "c" })], /nobody can say how a repeat ended/],
    ["of another test", [run(1, "passed", { display_title: titleOf({ commit: "b", key: `${KEY}_too` }) })], /it has to pass 20 times/],
    ["of another workflow, branch or start", [run(1, "passed", { isOurs: false })], /it has to pass 20 times/],
    ["one between them is gone", [run(3), run(1, "passed", { commit: "x" })], /a run of repeat\.yml that came after it is gone/],
    ["the first one after it is gone", [run(3), run(1, "passed", { minute: 1 })], /is gone/],
    ["the very first one is gone", [run(2)], /is gone/],
  ]) assert.match(why({ repeats: () => runs }), says, name);
  assert.equal(why({ repeats: () => [run(5), run(4, "passed", { minute: 1 }), run(2, "passed", { minute: 0 })] }), "", "a gap from before the failure hides nothing of it");
  assert.equal(why({ repeats: () => [run(2), run(1, "not played")] }), "", "one that a person stopped before anything failed");
});

test("a second failure closes until the cause is known, and that ends only what was before it", () => {
  const two = { failures: () => [record("d"), record("b")] }, CAUSE = `Cause of ${KEY}: `;
  assert.match(why(two), new RegExp(`at d: it failed at 2 commits, .*"${CAUSE}<what it was>"`));
  assert.match(why({ earlier: () => ["a"] }), /failed at 2 commits/, "one that only the issue remembers");
  assert.equal(why({ earlier: () => ["b"] }), "", "the same one");
  assert.equal(why({ failures: () => [record("b", { project: "desktop" }), record("b", { project: "phone" })] }), "", "on both screens of one run is one");
  assert.match(why({ failures: () => [record("b"), record("b", { name: "other" })] }), /^\S+ › other at b: it has to pass 20 times/, "each test for itself");
  // The change with the cause came in as c, e or f.
  const repeated = { ...two, repeats: () => [run(1, "passed", { commit: "d" })] };
  assert.equal(why({ ...repeated, causesOf: () => ["e"] }), "");
  assert.equal(why({ ...repeated, causesOf: () => ["c"] }), "", "the one after it is the first again, and needs the same as any other");
  assert.match(why({ ...two, causesOf: () => ["c"], repeats: () => [] }), /at d: it has to pass 20 times/);
  assert.match(why({ failures: () => [record("d"), record("c"), record("b")], causesOf: () => ["b"] }), /failed at 3 commits/, "no change explains a failure that it has itself");
  // One that was no chance also needs a green run with the repair in it.
  const again = { repeats: () => [run(1, "failed")], causesOf: () => ["c"] };
  assert.match(why(again), /its cause is known, and now a whole run has to be green/);
  for (const repeats of [undefined, [run(1, "unknown")], [run(2)], [run(1, "runs")], [run(1, "not played")], []]) {
    assert.notEqual(why({ causesOf: () => ["c"], repeats: () => repeats }), "", "nobody has seen that it was no more than chance");
    if (repeats) assert.equal(why({ causesOf: () => ["c"], repeats: () => repeats.filter(one => one.is !== "unknown"), hasPassedSince: () => true }), "");
  }
  assert.equal(why({ ...again, hasPassedSince: (failed, causes) => failed === "b" && causes[0] === "c" }), "");
  assert.match(why({ failures: () => [], earlier: () => ["a", "b"] }), /^$/, "without a new one an old one closes nothing");
  const old = { failures: () => [record("d")], earlier: () => ["b"], causesOf: at => at === KEY ? ["e"] : [] };
  assert.match(why(old), /at b: its cause is known, and now a whole run/, "of an old one nobody knows whether it was chance");
  assert.equal(why({ ...old, hasPassedSince: () => true }), "");
  // One more failure never asks for less.
  const more = { failures: () => [record("d"), record("b")], repeats: () => [run(2, "passed", { commit: "d" }), run(1, "failed")], causesOf: () => ["e"] };
  assert.match(why(more), /at b: its cause is known, and now a whole run has to be green/);
  assert.equal(why({ ...more, hasPassedSince: failed => failed === "b" }), "");
});

test("a failure that was more than chance counts too, and one break counts once", () => {
  // merge.mjs itself closes for one that is real, until a later whole run passed.
  assert.equal(why({ failures: () => [], reals: () => [real("b")] }), "");
  assert.match(why({ failures: () => [record("d")], reals: () => [real("b")], repeats: () => [run(1, "passed", { commit: "d" })] }), /at d: it failed at 2 commits/);
  const both = { failures: () => [], reals: () => [real("d"), real("b")] };
  assert.equal(why(both), "", "no run passed between them, so nobody had repaired it yet");
  assert.match(why({ ...both, isEnded: (one, other) => one.commit === "b" && other.commit === "d" }), /at d: it failed at 2 commits/);
  // Of three the last two are one, and each screen has its own.
  const three = { failures: () => [], reals: () => [real("d"), real("c"), real("a")], causesOf: () => ["b"], hasPassedSince: () => true };
  assert.equal(why({ ...three, isEnded: one => one.commit === "a" }), "");
  const phone = { project: "phone" }, passedOnce = (one, other) => one.commit === "a" && !one.project && other.commit === "c";
  assert.match(why({ failures: () => [], reals: () => [real("c", phone), real("c"), real("b", phone), real("a", phone), real("a")], isEnded: passedOnce }), /at c: it failed at 2 commits/, "one of them passed in between");
  assert.equal(why({ failures: () => [], reals: () => [real("c", phone), real("b", phone), real("a", phone), real("a")], isEnded: passedOnce }), "", "and did not fail again");
  assert.equal(why({ ...both, reals: () => [real("d", { key: "other › test" }), real("b")], isEnded: () => true }), "", "each test for itself");
  // A log that nobody can read may have named it.
  const nameless = { commit: "a" };
  assert.equal(why({ failures: () => [], reals: () => [nameless] }), "");
  assert.equal(why({ failures: () => [], reals: () => [{ ...nameless, commit: "b" }, nameless] }), "", "the same break");
  assert.match(why({ reals: () => [nameless] }), /^undefined at a: "Linux at GitHub" is red there, nobody can read which tests that were/);
  assert.match(why({ failures: () => [], reals: () => [{ ...nameless, commit: "b" }, nameless], isEnded: () => true }), /at a: .*\n.* at b: |at b: .*\n.* at a: /);
  // It is of the same break as the one after it, unless it passed in between, or that one was chance.
  const next = { failures: () => [], reals: () => [real("b"), nameless] }, HIDES = /at a: "Linux at GitHub" is red there/;
  assert.equal(why(next), "");
  assert.equal(why({ ...next, reals: () => [{ ...nameless, commit: "b" }, real("a")] }), "", "also the other way round");
  assert.match(why({ ...next, isEnded: () => true }), HIDES);
  assert.match(why({ ...next, failures: () => [record("b")], reals: () => [nameless] }), HIDES);
  assert.equal(why({ ...next, reals: () => [real("b"), nameless], isEnded: () => true, isNamedIn: (one, other) => one.commit === "a" && other.key === KEY }), "", "its log names this one");
  // A repeat knows only the key, so the whole run that found it says which test it is.
  const repeated = { reals: () => [nameless], repeats: () => [run(1, "failed")] };
  assert.match(why(repeated), HIDES);
  assert.doesNotMatch(why({ ...repeated, isNamedIn: (one, other) => other.name === record("b").name && Boolean(other.step) }), HIDES);
  // Two tries without names are one break too, as long as nothing passed between them.
  const twice = { failures: () => [], reals: () => [{ ...nameless, created_at: at(9) }, { ...nameless, created_at: at(5) }] };
  assert.equal(why(twice), "");
  assert.match(why({ ...twice, isEnded: () => true }), HIDES);
  // Whether the one with a name passed in between, wherever it stands.
  const isEnded = (one, other) => one.key === KEY && one.commit === "a" && other.commit === "b";
  assert.match(why({ ...next, isEnded }), HIDES);
  assert.match(why({ ...next, reals: () => [{ ...nameless, commit: "b" }, real("a")], isEnded }), /at b: "Linux at GitHub" is red there/);
  assert.equal(why({ ...next, reals: () => [{ ...nameless, created_at: at(5) }, real("a", { created_at: at(9) })] }), "", "what two tries saw at one commit");
  assert.doesNotMatch(why({ failures: () => [record("b")], reals: () => [{ ...nameless, commit: "b", created_at: at(5) }] }), /is red there/, "also if one of them was chance");
  assert.match(why({ failures: () => [record("a")], reals: () => [{ ...nameless, created_at: at(20) }] }), HIDES, "another try at the same commit");
  assert.doesNotMatch(why({ failures: () => [record("a")], reals: () => [{ ...nameless, created_at: at(10) }] }), HIDES, "the same try");
  // Each try of a run counts, if something passed between them.
  const TIMES_HERE = /at b: it failed 2 times at this commit, so its cause has to be known/;
  assert.match(why({ triesOf: () => [at(5), at(10)] }), TIMES_HERE);
  const tries = [real("b", { created_at: at(9) }), real("b", { created_at: at(5) })];
  assert.equal(why({ failures: () => [], reals: () => tries }), "", "and nothing passed between them");
  assert.match(why({ failures: () => [], reals: () => tries, isEnded: () => true }), TIMES_HERE);
  // The cause has to be in both, and a run that is green with it.
  assert.match(why({ ...both, isEnded: () => true, causesOf: () => ["e"] }), /its cause is known, and now/);
  assert.equal(why({ ...both, isEnded: () => true, causesOf: () => ["e"], hasPassedSince: () => true }), "");
  // A repeat that failed counts also where no whole run did, but only of what the rule is about.
  const red = { failures: () => [], repeats: () => [run(1, "failed", { commit: "c" })] };
  assert.match(why(red), /at c: it failed again when it was repeated at rest: run\/1/);
  assert.equal(why({ ...red, isAbout: () => false }), "");
  assert.equal(why({ ...red, repeats: () => [run(1, "failed", { commit: "c", isOurs: false })] }), "");
});

test("what no script can repeat is for the keeper of main, and no line says how to start it", () => {
  const PANEL = { file: "web/tests/panel/closed-frame.spec.ts", name: "nothing leaves", step: "Browser: test:panel", project: "webkit" };
  const says = why({ failures: () => [record("b", PANEL)], repeats: () => [] });
  assert.match(says, /at b: it has to be repeated at rest, and no script repeats a test of this kind, so the keeper of main decides with the lead$/);
  assert.doesNotMatch(says, /repeat-at-rest/);
});

test("a red step without all of its names may hide one, and one that plays no tests hides none", () => {
  for (const [isIt, ...lines] of [[true, "FAIL  Rust: the tests"], [true, "failed  Contracts  a", "1 of 2 named  Contracts"], [true, "FAIL  Kind: deployment"], [false, "1 of 2 named  Contracts"], [false, "failed  Contracts  a"],
    [false, "FAIL  Rust: build the tests"], [false, "FAIL  Web: build the page"], [false, "FAIL  Rust: lint"], [false, "FAIL  Format"], [false, "FAIL  Repository"], [true, "FAIL  A step from before"], [false, "passed  Web  a"]]) assert.equal(hasNameless(lines), isIt, String(lines));
});

test("a red log hides nothing of a test that it names, and one of the page needs a line for each of its screens", () => {
  const one = { file: "web/tests/browser/a.spec.ts", name: "a › b", step: "Browser: test:browser", project: "phone" }, line = (is, screen, file = "a") => `${is}  Browser: test:browser  [${screen}] › tests/browser/${file}.spec.ts:2:1 › a › b`;
  for (const is of ["passed", "skipped", "failed", "not tried"]) assert.equal(isNamed([line("passed", "phone"), line(is, "desktop"), "FAIL  Browser: test:browser"], one), true, is);
  // Of a step that names all its tests, or that never ran, nothing is hidden.
  for (const lines of [[line("passed", "phone")], ["pass  Browser: test:browser"], ["not run  Browser: test:browser"], ["1 of 2 named  Browser: test:browser"]]) assert.equal(isNamed([...lines, "FAIL  Contracts"], one), true, String(lines));
  for (const lines of [[line("passed", "phone"), "FAIL  Browser: test:browser"], [line("passed", "desktop"), "FAIL  Browser: test:browser"], ["FAIL  Contracts"], []]) assert.equal(isNamed(lines, one), false, String(lines));
  // Safari's engine plays one file of them too, in another step, and nobody reads its lines.
  const artifacts = [line("passed", "phone", "artifacts"), line("passed", "desktop", "artifacts")], its = { ...one, file: "web/tests/browser/artifacts.spec.ts" };
  assert.deepEqual([isNamed(artifacts, its), isNamed([...artifacts, "1 of 2 named  Browser: test:panel"], its), isNamed([...artifacts, "FAIL  Browser: test:panel --grep @mac"], its)], [true, true, false]);
  assert.equal(isNamed([line("passed", "phone"), line("passed", "desktop"), "FAIL  Browser: test:panel"], one), true);
  // A panel has other screens.
  assert.equal(isNamed(["passed  Browser: test:panel  [chrome] › tests/panel/a.spec.ts:2:1 › a › b", "FAIL  Browser: test:panel"], { ...one, file: "web/tests/panel/a.spec.ts", step: "Browser: test:panel", project: "chrome" }), false);
  const rust = { file: "journeys/one-tap.rs", program: "one-tap", name: "it_works", step: "Rust: the tests" };
  assert.deepEqual(["passed", "failed", "not tried"].map(is => isNamed([`${is}  Rust: the tests  one-tap it_works`, "FAIL  Rust: the tests"], rust)), [true, true, true]);
  assert.equal(isNamed(["passed  Rust: the tests  one-tap it_does_not", "FAIL  Rust: the tests"], rust), false);
  // What plays on one screen only is what the page's own settings say.
  const phone = /\{ name: "phone",[^]*?\n {4}\{|\{ name: "phone",[^]*?\n {2}\]/.exec(readFileSync(new URL("../web/playwright.config.ts", import.meta.url), "utf8"))[0];
  assert.deepEqual([/testIgnore: (.+?),/.exec(phone)[1], /grepInvert: \/(.+?)\/ /.exec(phone)[1]], ['"notices.spec.ts"', "a change during the tap \\(keyboard\\)"]);
  assert.deepEqual([{ file: "web/tests/browser/notices.spec.ts", name: "a" }, { ...one, name: "a change during the tap (keyboard)" }, one].map(one => screensOf(one).length), [1, 1, 2]);
});

test("a log names each test that failed, whatever kind it is", () => {
  assert.deepEqual(failuresIn(["passed  Web  x", "FAIL  Web", "failed  Browser: test:host  [phone] › tests/host/a.spec.ts:3:1 › a group › it  is", "failed  Rust: the tests  agent_room way_out::closed", "failed  Script: merge  it (goes)"]), [
    { step: "Browser: test:host", project: "phone", file: "web/tests/host/a.spec.ts", name: "a group › it  is" }, { step: "Rust: the tests", program: "agent_room", name: "way_out::closed" }, { step: "Script: merge", name: "it (goes)" },
  ]);
});

test("only a line of its own names the cause, and it has to say something", () => {
  for (const text of [`Cause of ${KEY}: two taps met`, `Why\r\n- **Cause of \`${KEY}\`:** two taps met\r\n`, `## Cause of ${KEY}: two taps met`]) assert(saysCause(text, KEY), text);
  for (const text of [undefined, "", `Cause of ${KEY}:`, `Cause of ${KEY}: `, `Cause of ${KEY}_too: two taps met`, `We looked for the Cause of ${KEY}: nothing`, `> Cause of ${KEY}: two taps met`, `Cause of ${NAME}: two taps met`]) assert(!saysCause(text, KEY), text);
});

test("whether it passed elsewhere is read by its whole name, step and screen", () => {
  const page = { file: "web/tests/browser/menus.spec.ts", name: "a group › a key: 1:2 › x", step: "Browser: test:browser", project: "phone", said: "Error" };
  const line = "passed  Browser: test:browser  [phone] › tests/browser/menus.spec.ts:14:3 › a group › a key: 1:2 › x";
  assert(hasPassed([line], page));
  for (const other of [line.replace("passed", "failed"), line.replace("[phone]", "[desktop]"), line.replace("menus.spec", "more-menus.spec"), `${line} too`, line.replace("test:browser", "test:host")]) assert(!hasPassed([other], page), other);
  assert(hasPassed([LINE], record("b")));
  for (const other of [`${LINE}_too`, LINE.replace("one-tap", "two-taps"), LINE.replace("passed", "not tried"), LINE.replace(STEP, "Rust: Orchard as a service")]) assert(!hasPassed([other], record("b")), other);
  assert(!hasPassed([LINE], record("b", { said: "nothing" })), "nobody knows its program");
  // By a log alone, where nobody knows the file.
  assert(hasPassed([LINE], { step: STEP, program: "one-tap", name: NAME }));
  assert(!hasPassed([LINE], { step: STEP, program: "two-taps", name: NAME }));
  assert(hasPassed(["passed  Script: merge  it goes"], { step: "Script: merge", name: "it goes" }));
});

test("a test guards by the mark of its file, and what nobody can read may guard", () => {
  const PAGE = "web/tests/browser/a.spec.ts", quiet = "// Guards nothing\ntest(\"a\", () => {});\n", loud = "// Guards tap: a tap counts once\ntest(\"a\", () => {});\n";
  const is = (file, name, text) => isGuarding({ file, name }, text);
  assert.deepEqual([is(PAGE, "a", quiet), is(PAGE, "a", loud), is(PAGE, "a", undefined), is(PAGE, "a", "test(\"a\", () => {});\n")], [false, true, true, true]);
  assert.deepEqual([is("journeys/a.rs", "a", "// Guards nothing\n"), is("journeys/a.rs", "inner::a", "// Guards nothing\n")], [false, true]);
});

test("a test ended in one way if the log says so, and in any that nobody can rule out if not", () => {
  const RUST = record("b"), of = is => LINE.replace("passed", is), UNKNOWN = ["passed", "failed", "skipped", "gone"];
  for (const [ends, tests] of [[["passed"], [LINE]], [["failed"], [of("failed")]], [["skipped"], [of("skipped")]], [["skipped"], [of("not tried")]], [["passed", "skipped"], [LINE, of("not tried")]],
    [["gone"], [`${LINE}_too`]], [["gone"], ["FAIL  Format"]], [["passed", "gone"], [`1 of 2 named  ${STEP}`]], [UNKNOWN, [`FAIL  ${STEP}`]], [["passed"], [LINE, `FAIL  ${STEP}`]], [UNKNOWN, undefined]]) assert.deepEqual(endsOf(tests, RUST), ends, String(tests));
});

const step = (name, conclusion) => ({ name, conclusion }), job = (measured, played, said) => ({ steps: [step("Tools", "success"), step(STEPS.measure, measured), step(STEPS.play, played), step(STEPS.say, said)] });
const DONE = { status: "completed", conclusion: "success", run_attempt: 1 }, FAILED = { ...DONE, conclusion: "failure" }, STOPPED = { ...DONE, conclusion: "cancelled" };
test("a run says by its steps how it ended, also if somebody stopped it or started it again", () => {
  for (const [is, run, ...jobs] of [
    ["passed", DONE, job("success", "success", "success")],
    ["failed", FAILED, job("success", "failure", "failure")],
    ["failed", FAILED, job("failure", "skipped", "failure")],
    ["failed", STOPPED, job("success", "cancelled", "failure")],
    ["failed", { ...DONE, run_attempt: 2 }, job("success", "failure", "failure"), job("success", "success", "success")],
    ["failed", { ...DONE, status: "in_progress", conclusion: null }, job("success", "failure", null)],
    ["runs", { ...DONE, status: "in_progress", conclusion: null }, job("success", null, null)],
    ["runs", { ...DONE, status: "queued", conclusion: null }],
    ["not played", FAILED, job("failure", "skipped", "success")],
    ["not played", FAILED, job("success", "failure", "success")],
    ["not played", FAILED, job("skipped", "skipped", "skipped")],
    ["not played", STOPPED, job("success", "cancelled", "success")],
    ["not played", { ...DONE, run_attempt: 2 }, job("success", "cancelled", "success"), job("success", "success", "success")],
    ["not played", { ...DONE, run_attempt: 2 }, job("skipped", "skipped", "skipped"), job("success", "success", "success")],
    ["unknown", STOPPED, job("success", "cancelled", "cancelled")],
    ["unknown", STOPPED, job("success", "cancelled", "skipped")],
    ["unknown", { ...DONE, run_attempt: 2 }, job("success", "success", "success")],
    ["unknown", DONE],
    ["unknown", { ...DONE, status: "queued", conclusion: null, run_attempt: 2 }, { ...job("success", "cancelled", "cancelled"), run_attempt: 1 }],
    ["unknown", { ...DONE, status: "in_progress", conclusion: null, run_attempt: 2 }, { ...job("success", "cancelled", "cancelled"), status: "completed" }, { ...job("success", null, null), status: "in_progress" }],
    ["unknown", { ...DONE, status: "queued", conclusion: null, run_attempt: 2 }],
    ["unknown", { ...DONE, status: "in_progress", conclusion: null }, { ...job("success", "cancelled", "cancelled"), status: "completed" }],
    ["runs", { ...DONE, status: "in_progress", conclusion: null, run_attempt: 2 }, { ...job("success", "cancelled", "success"), run_attempt: 1 }, { ...job("success", null, null), run_attempt: 2 }],
  ]) assert.equal(howItEnded(run, jobs), is, JSON.stringify([run, jobs]));
});

const REAL = "Red, and real: Something", CHANCED = "Red by chance only: 1 test passed in all tries", GREEN = "Passed the whole: 1 test, 0 skipped, in 5 min", BROKE = LINE.replace("passed", "failed"), LEFT_OUT = LINE.replace("passed", "not tried"), FORMAT = "FAIL  Format";
const PAGE = "web/tests/browser/quiet.spec.ts", REPEAT = { status: "completed", conclusion: "success", run_attempt: 1 }, sha = name => name.padEnd(40, "0");
/**
 * What closes `main` by all that Git and GitHub say, without a process for it. `results` has whole runs, the oldest first: the commit, what its status
 * says, the lines of its log, and its name if that is not GitHub's. The commits are a, b, c and so on. `runs` has repeats: the commit, what GitHub says of the run, and its jobs.
 * `records` has the checks "Failed by chance" about this test: the commit, the minute, where each result takes one, and what else it says. `files` has what is
 * there, and `issue` what the one of this test says at its end.
 */
function hubOf(results, { runs = [], cause, says = `Cause of ${KEY}: two taps met`, reads = says, records = [], files = [FILE], issue, commits = [...new Set(results.map(([commit]) => commit))].toSorted() } = {}) {
  const all = results.map(([commit, description, tests, context = AT_GITHUB], id) => ({ id, commit: sha(commit), context, description, tests, state: description.startsWith("Passed") ? "success" : "failure", created_at: at(id), target_url: `x/actions/runs/${id}` })).toReversed();
  const states = commits.map(sha).toReversed(), textAt = (_, file) => file === PAGE ? "// Guards nothing\n" : file === FILE ? "// Guards tap: a tap counts once\n" : undefined;
  const git = (...words) => {
    if (words[0] === "ls-tree") return files.join("\n");
    if (words[0] === "rev-list") return states.slice(0, words.at(-1).includes("..") ? -1 : undefined).join("\n");
    return words.includes("--diff-filter=A") ? states.at(-1) : cause ? `${sha(cause)} Merge pull request #7 from somebody/repair` : "";
  };
  const answers = [
    [/^graphql .*pullRequest/s, () => ({ data: { repository: { p7: { number: 7, body: says, mergedAt: at(50), mergeCommit: { oid: sha(cause) } } } } })],
    [/^graphql /, () => ({ data: { repository: Object.fromEntries(states.map((oid, nth) => [`c${nth}`, { oid, status: null, checkSuites: { pageInfo: {}, nodes: records.filter(([commit]) => sha(commit) === oid).map(([, minute, more]) => ({ app: { slug: "github-actions" }, checkRuns: { pageInfo: {}, nodes: [{ completedAt: minute === undefined ? undefined : at(minute), text: `\n\n<!-- again ${JSON.stringify([record(undefined, more)])} -->` }] } })) } }])) } })],
    [/repeat\.yml\/runs/, () => ({ workflow_runs: runs.map(([commit, more], nth) => ({ id: 900 + nth, run_number: nth + 1, event: "workflow_dispatch", path: ".github/workflows/repeat.yml", head_branch: "main", head_sha: states[0], created_at: at(40 + nth), html_url: `run/${nth + 1}`, display_title: titleOf({ commit: sha(commit), key: KEY }), ...REPEAT, ...more })) })],
    // More runs than it lists, so it asks for each result of each commit.
    [/workflows\/\w+\.yml\/runs/, () => ({ total_count: 1000, workflow_runs: [] })],
    [/runs\/9\d\d\/jobs/, id => ({ jobs: runs[id - 900][2] ?? [job("success", "success", "success")] })],
    [/runs\/\d+\/jobs/, id => ({ jobs: all.filter(one => one.id === id).map(one => ({ id, name: one.context === AT_OWNERS ? "Check" : "Result", head_sha: one.commit })) })],
    [/jobs\/\d+\/logs/, id => (all.find(one => one.id === id).tests ?? []).map(line => `x Test: ${line}`).join("\n")],
  ];
  const gh = (_, ...words) => {
    const asked = words.join(" "), said = asked.includes("/issues?") ? issue ? JSON.stringify({ number: 5, html_url: "issue/5", state: "open", body: `<!-- chance ${JSON.stringify({ key: KEY, commits: [], ...issue })} -->` }) : "" : answers.find(([pattern]) => pattern.test(asked))[1](Number(/(?:runs|jobs)\/(\d+)/.exec(asked)?.[1]));
    return typeof said === "string" ? said : JSON.stringify(said);
  };
  const isBefore = (one, other) => other.startsWith("refs/") || one <= other;
  return lookAt({ gh, git, isBefore, textAt, statusesOf: commit => all.filter(one => one.commit === commit), strictYes: () => [reads] });
}
const closes = (results, more) => whatCloses(hubOf(results, more)).map(one => one.why).join("\n");
const ONCE = [["a", CHANCED, [BROKE]]], RED_REPEAT = ["a", { conclusion: "failure" }, [job("success", "failure", "failure")]];

test("one that is real closes until it passed in a later run that is green as a whole", () => {
  const RED = ["a", REAL, [BROKE]], STILL = /^it failed again when a check tried it, and since then no whole run was green in which it passed$/;
  assert.match(closes([RED]), STILL);
  assert.match(closes([RED, ["a", "Failed: Format", [FORMAT]]]), STILL);
  assert.match(closes([RED, ["b", "Failed: Format", [FORMAT, LINE]], ["b", GREEN, [LEFT_OUT]]]), STILL);
  assert.equal(closes([RED, ["b", "Failed: Format", [FORMAT, LINE]], ["b", GREEN, [LINE]]]), "");
  const rerun = ["a", GREEN, [LINE]];
  assert.match(closes([RED, rerun]), STILL, "nobody repaired it");
  assert.match(closes([["a", REAL, [`FAIL  ${STEP}`]], rerun]), /nobody can read which tests that were, and it has not passed since$/);
  assert.equal(closes([["a", REAL, ["FAIL  Rust: build the tests"]], rerun]), "", "no test failed there");
  assert.match(closes([rerun, ["a", REAL, ["FAIL  Rust: build the tests"]]]), /so not every test could play, and it has not passed since$/, "the later try counts there too");
  assert.equal(closes([RED, rerun, ["b", GREEN, [LINE]]]), "");
  assert.match(closes([RED, ["b", CHANCED, [`failed  Browser: test:browser  [phone] › tests/browser/quiet.spec.ts:1:1 › a`, LINE]]]), STILL, "red by chance is not green");
  const whole = tests => closes([RED, ["b", GREEN, tests]]), named = tests => closes([RED, ["b", GREEN, tests]], { cause: "b" });
  for (const [tests, why] of [[[`${LINE}_too`], "it is gone"], [undefined, "nobody can read it"], [[LEFT_OUT], "it did not play"], [[LINE, LEFT_OUT], "its log says both"]]) assert.match(whole(tests), STILL, why);
  assert.match(whole([`pass  ${STEP}`]), STILL, "the step names no test, so nobody knows whether it played this one");
  assert.equal(whole([LINE, "1 of 2 named  Web"]), "", "another step lacks a name");
  assert.match(whole([`4 of 5 named  ${STEP}`]), STILL, "the fifth may be this one, and may have been skipped");
  assert.equal(whole([LINE, `4 of 5 named  ${STEP}`]), "");
  assert.equal(named([`${LINE}_too`]), "", "a strict review read why it is gone");
  assert.match(named(undefined), /has to be green with that change in it, and this test/);
  // However many commits came since.
  const commits = Array.from({ length: 99 }, (_, nth) => `c${String(nth).padStart(2, "0")}`);
  assert.match(closes([RED, ["c98", GREEN, [LEFT_OUT]]], { commits: ["a", ...commits] }), STILL);
});

test("what a red run cannot name closes too, and how the code is written waits its hour", () => {
  for (const [tests, says] of [[undefined, /nobody can read which tests that were, and it has not passed since$/], [[LINE], /nobody can read which/], [[`FAIL  ${STEP}`], /nobody can read which/], [["FAIL  A step from before"], /nobody can read which/], [["FAIL  Rust: build the tests"], /so not every test could play, and it has not passed since$/],
    [["failed  Script: merge  a"], /^it failed again/], [[FORMAT], /^$/], [["failed  Browser: test:browser  [phone] › tests/browser/quiet.spec.ts:1:1 › a"], /^$/], [[FORMAT, "1 of 2 named  Browser: test:panel"], /^$/]]) {
    assert.match(closes([["a", REAL, tests]]), says, String(tests));
    assert.equal(closes([["a", REAL, tests], ["b", GREEN, [LINE, "passed  Script: merge  a"]]]), "", String(tests));
  }
  const later = first => closes([["a", REAL, [first]], ["b", GREEN, [LINE]], ["c", REAL, [BROKE]], ["d", GREEN, [LINE]]]);
  assert.match(later(`FAIL  ${STEP}`), /one of them may have failed at another commit too/);
  assert.equal(later("FAIL  Rust: build the tests"), "", "a build hides no test");
});

test("more by chance than a check forgives closes until a whole run passed", () => {
  const more = { records: [["a"]], runs: [["a"]] }, MORE = /^"Linux at GitHub" is red there, and its check does not call that chance alone, and it has not passed since$/;
  for (const says of ["Red, and real: Rust: the tests", "Failed, and no part ran 3 tests"]) {
    const RED = ["a", says, [BROKE]];
    assert.match(closes([RED], more), MORE, says);
    assert.match(closes([RED, ["b", "Failed: Format", [FORMAT, LINE]]], more), MORE, "that run was red too");
    assert.equal(closes([RED, ["b", GREEN, [LINE]]], more), "");
    assert.equal(closes([RED, ["a", GREEN, [LINE]]], more), "", "each of them passed when it was tried again");
  }
  assert.equal(closes(ONCE, more), "");
  assert.equal(closes([["a", REAL, [FORMAT, BROKE]]], more), "", "how the code is written made it red");
});

test("what the owner's computer finds closes nothing, opens nothing and says nothing of a second failure", () => {
  const own = (...one) => [...one, AT_OWNERS], other = { by: AT_OWNERS };
  for (const [name, results, more] of [["real", [own("a", REAL, [BROKE])]], ["real, twice", [own("a", REAL, [BROKE]), own("b", GREEN, [LINE]), own("c", REAL, [BROKE])]], ["without a name", [own("a", REAL, undefined)]],
    ["by chance", [own("a", CHANCED, [BROKE])], { records: [["a", undefined, other]] }], ["by chance, without its record", [own("a", CHANCED, [BROKE])]], ["both", [own("a", REAL, [BROKE]), own("b", CHANCED, [BROKE])], { records: [["b", undefined, other]] }]])
    assert.equal(closes(results, more), "", name);
  const RED = ["a", REAL, [BROKE]];
  assert.match(closes([RED, own("a", GREEN, [LINE]), own("b", GREEN, [LINE])]), /since then no whole run was green in which it passed/, "it ends nothing");
  assert.match(closes([RED, own("b", GREEN, [LINE])], { cause: "b" }), /has to be green with that change in it/, "also not behind a repair");
  assert.match(closes([...ONCE, own("a", GREEN, [LINE])], { records: [["a"]] }), /has to pass 20 times at rest first/, "and it is no repeat at rest");
  // One that GitHub saw once stays the first one.
  assert.equal(closes([own("a", CHANCED, [BROKE]), ["b", CHANCED, [BROKE]]], { records: [["a", undefined, other], ["b"]], runs: [["b"]] }), "");
  assert.equal(closes([RED, own("b", GREEN, [LINE]), ["c", REAL, [BROKE]], ["d", GREEN, [LINE]]]), "", "a pass there is none between two failures");
  const issue = { commits: ["a", "b"].map(sha) }, second = more => closes([["a", GREEN, [LINE]], ["b", CHANCED, [BROKE]]], { records: [["b"]], runs: [["b"]], issue: { ...issue, ...more } });
  assert.match(second({}), /^it failed at 2 commits/, "one that only its issue remembers");
  assert.equal(second({ toldOnly: [sha("a")] }), "", "unless the issue says that only the owner's computer saw it");
  // Its record still wants an issue, because it closes nothing by itself.
  const left = issue => unremembered(hubOf([own("a", CHANCED, [BROKE])], { records: [["a", undefined, other]], issue })).map(one => one.commit);
  assert.deepEqual([left(), left({ commits: [sha("a")], toldOnly: [sha("a")] })], [[sha("a")], []]);
});

test("a file of the code that is called like a program of tests is none", () => {
  // A repeat says the file, and the log of a whole run only the program.
  const both = files => closes([["b", REAL, [BROKE]], ["c", GREEN, [LINE]]], { commits: ["a", "b", "c"], runs: [RED_REPEAT], files });
  assert.match(both([FILE]), /^it failed at 2 commits/);
  assert.match(both(["crates/host/src/one-tap.rs", FILE, "web/one-tap.rs", "crates/host/tests/one-tap/more.rs"]), /^it failed at 2 commits/);
  assert.match(both([FILE, "crates/host/tests/one-tap.rs"]), /^it failed again when it was repeated at rest/, "nobody knows which of two it is");
});

test("a newer failure hides nothing that an older one still needs", () => {
  const AGAIN = [["c", CHANCED, [BROKE]], ["c", "Failed: Format", [FORMAT, LINE]]], more = { cause: "b", runs: [RED_REPEAT, ["c"]] }, GREEN_WITH = /^its cause is known, and now a whole run has to be green with that change in it, and this test has to pass there$/;
  assert.match(closes([...ONCE, ["b", GREEN, [LEFT_OUT]]], { ...more, runs: [RED_REPEAT] }), GREEN_WITH);
  assert.match(closes([...ONCE, ["b", GREEN, [LEFT_OUT]], ...AGAIN], more), GREEN_WITH);
  assert.equal(closes([...ONCE, ["b", GREEN, [LINE]], ...AGAIN], more), "");
});

test("one run that is green as a whole with the repair is enough, however many tries saw it fail", () => {
  const after = other => closes([ONCE[0], ["a", REAL, other], ["b", GREEN, [LINE]]], { cause: "b", runs: [RED_REPEAT] });
  assert.equal(after([FORMAT, LINE]), "", "it was red for something else");
  assert.equal(after([BROKE]), "", "both tries saw it, and the test passed in a green one since");
  assert.match(after([`FAIL  ${STEP}`]), /nobody can read which tests that were/);
  assert.match(closes([...ONCE, ["b", GREEN, [LEFT_OUT]]], { cause: "b", runs: [RED_REPEAT] }), /has to be green/, "a green run that did not try it");
});

test("a cause opens only with a green run that played this very test, on each screen that played it before", () => {
  const WITH = /^its cause is known, and now a whole run has to be green with that change in it, and this test has to pass there$/, green = (at, tests) => [[at, GREEN, tests]];
  // Only the repeat saw it fail, so no whole run has a record of it.
  const after = tests => closes([...green("a", [LINE]), ...green("b", tests)], { cause: "b", runs: [RED_REPEAT] });
  assert.equal(after([LINE]), "");
  assert.equal(after([`${LINE}_too`]), "", "a strict review read why it is gone");
  for (const tests of [[LEFT_OUT], [LINE.replace("passed", "skipped")], undefined]) assert.match(after(tests), WITH, String(tests));
  assert.match(closes([...green("a", [LINE]), ["b", GREEN, [LEFT_OUT]], ["b", "Failed: Format", [FORMAT, LINE]]], { cause: "b", runs: [RED_REPEAT] }), WITH, "where it passed, not all was green");
  assert.match(closes([...green("a", [LEFT_OUT]), ...green("b", [LEFT_OUT])], { cause: "b", runs: [RED_REPEAT] }), WITH, "no run ever played it");

  const LOUD = "web/tests/browser/loud.spec.ts › a", both = (phone, desktop) => [["phone", phone], ["desktop", desktop]].map(([screen, is]) => `${is}  Browser: test:browser  [${screen}] › tests/browser/loud.spec.ts:2:1 › a`);
  const more = { cause: "b", says: `Cause of ${LOUD}: two taps met`, runs: [["a", { conclusion: "failure", display_title: titleOf({ commit: sha("a"), key: LOUD }) }, RED_REPEAT[2]]] };
  const passed = both("passed", "passed"), failed = both("failed", "failed");
  for (const before of [[["a", CHANCED, failed], ["a", GREEN, passed]], green("a", passed), green("a", undefined)]) {
    const screens = tests => closes([...before, ...green("b", tests)], more);
    assert.equal(screens(passed), "", String(before));
    for (const some of [both("passed", "skipped"), both("skipped", "passed")]) assert.match(screens(some), WITH, String(before));
  }
  const quiet = both("passed", "passed").map(line => line.replace("loud", "quiet"));
  assert.match(closes([...green("a", passed), ...green("b", [...both("passed", "skipped"), ...quiet])], more), WITH, "another file has a test of the same name");
  assert.equal(closes([...green("a", passed), ...green("b", [...passed, ...quiet.map(line => line.replace("passed", "skipped"))])], more), "", "and what became of that one does not matter");
  assert.match(closes([...green("a", passed), ...green("b", [passed[1]])], more), WITH, "the other screen has no line");
  const gone = [["a", CHANCED, undefined], ["a", GREEN, both("passed", "skipped")], ...green("b", both("passed", "skipped"))];
  assert.match(closes(gone, { ...more, records: [["a", undefined, { file: LOUD.split(" ")[0], name: "a", project: "desktop", step: "Browser: test:browser", said: "" }]] }), WITH, "only the record says on which screen");
  const one = both("skipped", "passed");
  assert.equal(closes([...green("a", one), ...green("b", one)], more), "", "it never played on the phone");
});

test("behind a cause nothing is forgotten that somebody saw, and nothing counts that nobody can read", () => {
  const WITH = /^its cause is known, and now a whole run has to be green with that change in it, and this test has to pass there$/, green = (at, tests) => [[at, GREEN, tests]];
  // Two runs saw the same break, each at a commit of its own.
  const both = [["a", REAL, [BROKE]], ["b", REAL, [BROKE]]];
  for (const more of [[], [["c", GREEN, [LEFT_OUT]]], [["c", CHANCED, [LINE, "failed  Browser: test:browser  [phone] › tests/browser/quiet.spec.ts:1:1 › a"]]]]) assert.match(closes([...both, ...more], { cause: "c", commits: ["a", "b", "c"] }), WITH, String(more));
  assert.equal(closes([...both, ["c", GREEN, [LINE]]], { cause: "c" }), "");
  // The desktop broke only at the second commit, and the green run played only the phone.
  const LOUD = "web/tests/browser/loud.spec.ts › a", page = (is, screen) => `${is}  Browser: test:browser  [${screen}] › tests/browser/loud.spec.ts:2:1 › a`, phone = page("failed", "phone");
  const screens = last => closes([["a", REAL, [phone]], ["b", REAL, [phone, page("failed", "desktop")]], ["c", GREEN, [page("passed", "phone"), last]]], { cause: "c", says: `Cause of ${LOUD}: two taps met` });
  assert.match(screens(page("skipped", "desktop")), WITH);
  assert.equal(screens(page("passed", "desktop")), "");
  // A test that is gone has to be gone from a log that is whole.
  const gone = (counted, tests) => closes([["a", REAL, [BROKE]], ["b", `Passed the whole: ${counted}, in 5 min`, tests]], { cause: "b" }), OTHER = "passed  Web  x";
  assert.equal(gone("1 test, 0 skipped", [OTHER]), "");
  assert.equal(gone("4 tests, 1 skipped", [OTHER, "skipped  Web  y", "not tried  Web  z", "1 of 2 named  Contracts", "passed  Contracts  a"]), "", "what another step lacks counts too");
  assert.match(gone("2 tests, 0 skipped", [`${LINE}_too`, `1 of 2 named  ${STEP}`]), WITH, "its own step lacks a name");
  for (const counted of ["2 tests, 0 skipped", "1 test, 1 skipped", "5 tests"]) assert.match(gone(counted, [OTHER]), WITH, `${counted}, and only one has a line`);
  // It passed once, and a second try of that run had no way to play it.
  assert.equal(closes([["a", REAL, [BROKE]], ["b", GREEN, [LINE]], ["b", GREEN, [LEFT_OUT]]], { cause: "b" }), "");
  // Nobody has repeated it at rest, so it can be more than chance.
  assert.match(closes([ONCE[0]], { cause: "b", commits: ["a", "b"] }), WITH);
  assert.match(closes([ONCE[0], ["b", GREEN, [LEFT_OUT]]], { cause: "b" }), WITH);
  assert.equal(closes([ONCE[0], ["b", GREEN, [LINE]]], { cause: "b" }), "");
  // A log that lacks names, or says both of it.
  const after = tests => closes([["a", REAL, [BROKE]], ["b", GREEN, tests]], { cause: "b" });
  assert.match(after([`${LINE}_too`, `1 of 2 named  ${STEP}`]), WITH);
  assert.match(after([LINE, LEFT_OUT]), WITH);
  assert.equal(after([LINE, LEFT_OUT.replace(STEP, "Rust: Orchard as a service")]), "", "it plays in a step of its own");
  // The run that was red there for something else did not play it, so another one has to.
  const other = last => closes([["a", GREEN, [LINE]], ["a", REAL, [FORMAT, LEFT_OUT]], ["b", GREEN, [LEFT_OUT]], ...last], { cause: "b", runs: [RED_REPEAT] });
  assert.match(other([]), WITH);
  assert.equal(other([["b", GREEN, [LINE]]]), "");
  // A test inside a crate, whose file no log names. If nobody can tell which it is, its line is missing before and after.
  const INSIDE = "crates/store/src/lib.rs › a::b", its = is => `${is}  ${STEP}  orchard_store a::b`, more = { cause: "b", says: `Cause of ${INSIDE}: two taps met`, runs: [["a", { conclusion: "failure", display_title: titleOf({ commit: sha("a"), key: INSIDE }) }, RED_REPEAT[2]]] };
  const inside = (is, files) => closes([...green("a", [its("passed")]), ...green("b", [its(is)])], { ...more, files });
  assert.equal(inside("passed", ["crates/store/src/lib.rs", FILE]), "");
  assert.match(inside("not tried", ["crates/store/src/lib.rs", FILE]), WITH);
  assert.match(inside("not tried", [FILE]), WITH, "it never had a line, so it is not gone");
});

test("a repeat that nobody can read closes beside a real failure too, and also if nothing else failed", () => {
  const LOST = ["a", { conclusion: "cancelled" }, [job("success", "cancelled", "cancelled")]], LOST_IT = /^nobody can say how a repeat ended that was stopped: run\/1$/;
  const after = (first, tests, more) => closes([["a", ...first], ["b", GREEN, tests]], { runs: [LOST], ...more });
  assert.match(after([REAL, [BROKE]], [LINE]), LOST_IT);
  assert.match(after([GREEN, [LINE]], [LINE]), LOST_IT);
  assert.equal(after([REAL, [BROKE]], [LINE], { runs: [["a", { conclusion: "cancelled" }, [job("success", "cancelled", "success")]]] }), "", "its last step found no failure");
  assert.match(after([GREEN, [LINE]], [LEFT_OUT], { cause: "b" }), /has to be green with that change in it, and this test/);
  assert.equal(closes([["a", GREEN, [LINE]], ["b", GREEN, [LINE]]], { runs: [LOST], cause: "b" }), "");
});

test("what ends a failure also ends its break, so the next one is a second failure", () => {
  // Merging opened at b, also if a later try there had no way to play the test.
  const RED = at => [at, REAL, [BROKE]], TWICE = /^it failed at 2 commits/, last = [["d", GREEN, [LINE]]];
  for (const between of [[["b", GREEN, [LINE]]], [["b", GREEN, [LINE]], ["b", GREEN, [LEFT_OUT]]]]) assert.match(closes([RED("a"), ["a", REAL, [BROKE]], ...between, RED("c"), ["c", GREEN, [LINE]], ...last]), TWICE);
  // What opened nothing ends no break either.
  assert.equal(closes([RED("a"), ["b", GREEN, [LEFT_OUT]], RED("c"), ...last]), "");
  assert.equal(closes([RED("a"), RED("b"), ["b", GREEN, [LINE]], ...last], { commits: ["a", "b", "d"] }), "", "the pass came after both");
  // The later one may be this test too, and nobody can read that.
  assert.match(closes([RED("a"), ["b", GREEN, [LINE]], ["c", REAL, [`FAIL  ${STEP}`]], ...last]), /one of them may have failed at another commit too/);
  // Two that nobody can name are of steps that hide nothing of each other, so the green run between them says no more than before.
  const other = [["a", REAL, ["FAIL  Contracts", "pass  Kind: deployment"]], ["b", GREEN, ["passed  Contracts  x", "pass  Kind: deployment"]], ["c", REAL, ["FAIL  Kind: deployment", "passed  Contracts  x"]]];
  assert.equal(closes([...other, ...last]), "");
});

test("what one try left as chance says nothing of another try at the same commit", () => {
  const CHANCE = ["a", CHANCED, [BROKE]], RED = ["a", REAL, [BROKE]], other = ["a", GREEN, [LINE]], fixed = ["b", GREEN, [LEFT_OUT]], more = { cause: "b", runs: [["a"]] };
  for (const [first, second, minute] of [[CHANCE, RED, 0], [RED, CHANCE, 1]]) {
    const tries = [first, second, other, fixed], records = [["a", minute]];
    assert.match(closes(tries, { ...more, records }), /has to be green with that change in it/);
    assert.match(closes(tries, { ...more, records: [["a"]] }), /has to be green/, "nobody knows whose it is");
    assert.equal(closes([...tries, ["b", GREEN, [LINE]]], { ...more, records }), "");
  }
  // Beside a real failure of another test in its own try it is still chance, and so nothing that has to be green.
  const quiet = "failed  Browser: test:browser  [phone] › tests/browser/quiet.spec.ts:1:1 › a";
  assert.equal(closes([["a", REAL, [quiet]], ["a", REAL, [quiet, BROKE]], other, fixed], { ...more, records: [["a", 1]] }), "");
  assert.equal(closes([["a", REAL, [quiet, BROKE]], other, fixed], { ...more, records: [["a"]] }), "", "there is only one try");
});

test("a change explains only what failed before it, and only with a cause", () => {
  const twice = [...ONCE, ["b", CHANCED, [BROKE]]], TWICE = /^it failed at 2 commits/;
  assert.match(closes(twice, { runs: [["a"]] }), TWICE);
  assert.match(closes(twice, { runs: [["a"]], cause: "b" }), /^it has to pass 20 times at rest first/, "its own failure is new");
  const both = [...twice, ["c", GREEN, [LINE]]], runs = [["a"], ["b"]], EXAMPLE = `Cause of ${KEY}: <what it was>`;
  assert.equal(closes(both, { runs, cause: "c" }), "");
  for (const more of [{ says: EXAMPLE }, { reads: EXAMPLE }]) assert.match(closes(both, { runs, cause: "c", says: `Cause of ${KEY}: two taps met`, ...more }), TWICE);
});

test("what nobody can read between two failures counts as a pass, and one that did not play as none", () => {
  const between = (...lines) => closes([["a", REAL, [BROKE]], ["b", ...lines], ["c", REAL, [BROKE]], ["d", GREEN, [LINE]]]);
  for (const lines of [[GREEN, [LINE]], ["Failed: Format", [FORMAT, LINE]], ["Failed: Format", undefined], [REAL, [`FAIL  ${STEP}`]]]) assert.match(between(...lines), /it failed at 2 commits/, String(lines));
  for (const lines of [[GREEN, [LEFT_OUT]], ["Failed: Format", [FORMAT]], [REAL, [BROKE]]]) assert.equal(between(...lines), "", String(lines));
  assert.equal(closes([["a", REAL, [BROKE]], ["b", REAL, [BROKE]], ["b", GREEN, [LINE]], ["c", GREEN, [LINE]]]), "", "what came after both is not between them");
  // A green run that did not try it ends nothing either.
  assert.match(closes([["a", REAL, [BROKE]], ["b", GREEN, [LEFT_OUT]]]), /since then no whole run was green in which it passed/);
});

test("a test that broke on one screen and then on another broke twice, if it passed there before", () => {
  const page = (is, screen) => `${is}  Browser: test:browser  [${screen}] › tests/browser/loud.spec.ts:2:1 › a`, both = (phone, desktop) => [page(phone, "phone"), page(desktop, "desktop")];
  const twice = second => closes([["a", REAL, both("failed", "passed")], ["b", REAL, second], ["c", GREEN, both("passed", "passed")]]);
  assert.match(twice(both("passed", "failed")), /^it failed at 2 commits/);
  assert.equal(twice(both("failed", "passed")), "", "it is the same break");
});

test("a repeat that was stopped stays unknown while it runs once more", () => {
  assert.equal(closes(ONCE, { runs: [["a"]] }), "");
  assert.match(closes([...ONCE, ["a", GREEN, [LINE]], ["b", GREEN, [LINE]]]), /^it has to pass 20 times at rest first/, "a later whole run is no repeat at rest");
  const stopped = job("success", "cancelled", "cancelled"), UNKNOWN = /^nobody can say how a repeat ended that was stopped: run\/2$/;
  assert.match(closes(ONCE, { runs: [["a"], ["a", { conclusion: "cancelled" }, [stopped]]] }), UNKNOWN);
  const more = { status: "queued", conclusion: null, run_attempt: 2 };
  assert.match(closes(ONCE, { runs: [["a"], ["a", more, [{ ...stopped, run_attempt: 1 }]]] }), UNKNOWN);
  assert.match(closes(ONCE, { runs: [["a"], ["a", more, []]] }), UNKNOWN, "GitHub does not list the first one");
  assert.match(closes(ONCE, { runs: [["a", { status: "in_progress", conclusion: null }, [{ ...job("success", null, null), run_attempt: 1 }]]] }), /^it is being repeated now: run\/1$/);
});

test("a run by chance whose log lacks a name closes, because the other one can be the same test on another screen", () => {
  const line = (is, screen) => `${is}  Browser: test:browser  [${screen}] › tests/browser/loud.spec.ts:2:1 › a`;
  assert.match(closes([["a", CHANCED, [line("failed", "desktop"), "1 of 2 named  Browser: test:browser"]]]), /is red by chance, and nobody can read yet which tests that were/);
  assert.match(closes([["a", CHANCED, [line("failed", "desktop")]]]), /^it has to pass 20 times at rest first/);
});

test("a round counts only if everything passed and the test itself was among it", () => {
  const rust = readKey(KEY), page = readKey("web/tests/browser/a.spec.ts › a group › it is");
  const passed = `---- one-tap ${NAME} stdout ----\ntest ${NAME} ... ok\n---- one-tap other stdout ----\nNot tried: no Codex here\n\ntest result: ok. 2 passed; 0 failed; 0 ignored;\n`;
  assert.equal(wrongWith({ code: 0, said: passed, what: rust }), undefined);
  const shown = "  ✓  1 \x1b[2m[desktop] › tests/browser/a.spec.ts:3:1 › a group › it is\x1b[22m (1.2s)\n\n  1 passed (3.0s)\n";
  assert.equal(wrongWith({ code: 0, said: shown, what: page }), undefined);
  for (const [what, said, code = 0] of [[rust, passed, 101], [page, shown, 1], [rust, `Failed just now: one-tap other\n${passed}`], [page, `  ✘  2 [phone] › tests/browser/a.spec.ts:3:1 › a group › it is (1.2s)\n${shown}`], [page, shown.replace("  1 passed", "  1 failed\n  1 passed")]])
    assert.equal(wrongWith({ code, said, what })?.hasFailed, true, said);
  for (const [what, said] of [[rust, passed.replace(`one-tap ${NAME} stdout`, `one-tap ${NAME} ignored`)], [rust, passed.replace(`${NAME} ... ok`, "Not tried: no room here")], [rust, passed.replaceAll(NAME, `${NAME}_too`)], [page, shown.replace("✓", "-")], [page, shown.replace("it is", "it is too")], [page, "Nothing"]])
    assert.deepEqual(wrongWith({ code: 0, said, what }), { why: "This computer did not play the test." }, said);
  assert(!hasFailed(`Failed just now: one-tap a\n\nSIGINT stopped this. 3 never began. These still ran:\n    one-tap a\n`), "what only still ran when somebody stopped it");
});

test("it repeats the whole file, or by its name the test alone, and nothing that no check tries again", () => {
  const packages = [{ name: "host", targets: [{ kind: ["test"], name: "one-tap", src_path: `/x/${FILE}` }] }];
  assert.deepEqual(roundOf(readKey(KEY), packages).play[0].slice(1, 9), ["scripts/rust-tests.mjs", "--verbose", "--limit", "600", "--times", "1", "--only", FILE]);
  assert(roundOf(readKey(KEY, true), packages).play[0].includes(`${FILE} ${NAME}`));
  const page = isAlone => roundOf(readKey("web/tests/browser/a.spec.ts › a group › it is", isAlone)).play[0];
  assert.deepEqual([page(false).some(one => one.startsWith("--grep")), page(true).includes("--grep=a group it is")], [false, true]);
  for (const key of [undefined, "", FILE, "scripts/merge.test.mjs › a", "../x.rs › a", "journeys/a.rs › a; b"]) assert.throws(() => readKey(key, true), String(key));
});

/** Without what a check tells its own steps, for example that the page is built already. The job of the workflow has none of it. */
const own = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("ORCHARD_")));
/** Plays a step of the workflow with a page test and a pnpm that says `said` for the round of this number. */
function steps(said, more = {}) {
  const folder = mkdtempSync(join(tmpdir(), "repeat-")), bin = join(folder, "bin"), rounds = join(folder, "rounds");
  mkdirSync(bin);
  writeFileSync(join(bin, "pnpm"), `#!/bin/sh\necho "$ORCHARD_PAGE_IS_BUILT $COMMIT$TEST$CI $*" >> "${folder}/asked"\ncase "$*" in *test:browser*) echo x >> "${rounds}"\ncase $(wc -l < "${rounds}" | tr -d ' ') in ${said} esac ;; esac\n`);
  chmodSync(join(bin, "pnpm"), 0o755);
  const env = { ...own, PATH: [bin, process.env.PATH].join(delimiter), RUNNER_TEMP: folder, CI: "true", COMMIT: "b", TEST: "web/tests/browser/a.spec.ts › it is", ...more };
  const ends = ["--measure", "--play", "--say"].map(step => spawnSync(process.execPath, [join(ROOT, "scripts/repeat-at-rest.mjs"), step], { env, encoding: "utf8", cwd: folder }));
  const read = name => existsSync(join(folder, name)) ? readFileSync(join(folder, name), "utf8").trim().split("\n") : [], all = { codes: ends.map(one => one.status), asked: read("asked"), rounds: read("rounds").length, said: ends.map(one => one.stdout + one.stderr) };
  rmSync(folder, { recursive: true, force: true });
  return all;
}
const GOOD = 'echo "  ✓  1 [desktop] › tests/browser/a.spec.ts:3:1 › it is (1ms)"; echo; echo "  1 passed (1.0s)"', BAD = 'echo "  ✘  1 [desktop] › tests/browser/a.spec.ts:3:1 › it is (1ms)"; echo; echo "  1) [desktop] › tests/browser/a.spec.ts:3:1 › it is ──"; echo; echo "    Error: it broke"; echo; echo "  1 failed"; exit 1';
test("it plays the file once to measure it and then exactly 20 times, and ends at the first failure", () => {
  const good = steps(`*) ${GOOD} ;;`);
  assert.deepEqual([good.codes, good.rounds], [[0, 0, 0], 1 + TIMES], good.said.join("\n"));
  assert.equal(TIMES, 20);
  assert.match(good.said[1], /^Passed 20 of 20\.$/m);
  assert.deepEqual([good.asked.slice(0, 3).map(line => line.trim()), good.asked.filter(line => line.startsWith("1  ")).length], [["--dir web install --frozen-lockfile", "--dir web built", good.asked[2]], 1 + TIMES], "the page is built once, and no test gets what the job was asked");
  for (const [nth, codes, rounds] of [[1, [1, 0, 1], 21], [7, [0, 1, 1], 7], [21, [0, 1, 1], 21]]) {
    const { codes: its, rounds: played, said } = steps(`${nth}) ${BAD} ;; *) ${GOOD} ;;`);
    assert.deepEqual([its, played], [codes, rounds], said.join("\n"));
    assert.match(said[2], /^It failed\.\nfailed: .*it is/m);
  }
  const died = steps(`2) exit 3 ;; *) ${GOOD} ;;`);
  assert.deepEqual([died.codes, died.rounds], [[0, 1, 1], 2], "one that says nothing has failed too");
});

test("the last step finds a failure in a round that somebody stopped, and nothing where none was", () => {
  const folder = mkdtempSync(join(tmpdir(), "repeat-")), ends = (said) => {
    writeFileSync(join(folder, "repeat.log"), said);
    return spawnSync(process.execPath, [join(ROOT, "scripts/repeat-at-rest.mjs"), "--say"], { env: { ...own, RUNNER_TEMP: folder }, encoding: "utf8" }).status;
  };
  const shown = "  \u2713  1 [desktop] \u203a tests/browser/a.spec.ts:3:1 \u203a it is (1ms)\n";
  assert.deepEqual([ends(shown), ends(`${shown}  \u2718  2 [phone] \u203a tests/browser/a.spec.ts:3:1 \u203a it is (1ms)\n`), ends("Failed just now: one-tap a\n"), ends("")], [0, 1, 1, 0]);
  rmSync(folder, { recursive: true });
});

test("the test alone repeats only if a round of its file takes too long, and nobody chooses that", () => {
  const isAlone = asked => asked.filter(line => line.startsWith("1  ")).map(line => line.includes("--grep=it is")), quick = steps(`*) ${GOOD} ;;`);
  assert.deepEqual(isAlone(quick.asked), Array(1 + TIMES).fill(false));
  assert.match(quick.said[0], /seconds, so all of it repeats\.$/m);
  // A clock that goes much faster.
  const slow = steps(`*) ${GOOD} ;;`, { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent("const now=performance.now.bind(performance);performance.now=()=>now()*1e6")}` });
  assert.deepEqual([slow.codes, isAlone(slow.asked)], [[0, 0, 0], [false, ...Array(TIMES).fill(true)]], slow.said.join("\n"));
  assert.match(slow.said[0], /seconds, so the test alone repeats, because more than 90 are too long\.$/m);
  assert(MOST * TIMES <= 30 * 60, "under half an hour");
});

const flow = readFileSync(join(ROOT, ".github/workflows/repeat.yml"), "utf8").replaceAll(/^ *#.*$/gm, "");
test("the workflow can only read, begins only when it is asked for at main, and says in its title what it repeats", () => {
  assert.match(flow, /^on:\n {2}workflow_dispatch:\n/m);
  assert.equal(flow.match(/^permissions:\n(?: {2}.*\n)+/m)[0], "permissions:\n  contents: read\n");
  assert.equal(flow.match(/permissions:/g).length, 1);
  assert.doesNotMatch(flow, /secrets\.|: write|\buses:|gh api|statuses|schedule:|pull_request|push:|continue-on-error|matrix/);
  assert.match(flow, /^cache-mode: none$/m);
  assert.match(flow, /^ {4}if: github\.ref == 'refs\/heads\/main'$/m);
  assert.match(flow, /^ {4}runs-on: ubuntu-24\.04$/m);
  const values = { commit: "b", test: KEY };
  assert.equal(/^run-name: "(.+)"$/m.exec(flow)[1].replaceAll(/\$\{\{ inputs\.(\w+) \}\}/g, (_, name) => values[name]), titleOf({ commit: "b", key: KEY }));
  assert.deepEqual([...flow.matchAll(/^ {6}(\w+):$/gm)].map(found => found[1]).slice(0, 2), ["commit", "test"], "nobody chooses how");
  const of = flow.slice(flow.indexOf("    steps:")), commands = [...of.matchAll(/^( +)run: (?:\|\n((?:\1 {2}.*\n|\s*\n)+)|(.+))/gm)].map(found => found[2] ?? found[3]);
  assert.equal(commands.length, 5);
  for (const one of commands) assert.doesNotMatch(one, /\$\{\{/);
  for (const [name, flag] of [[STEPS.measure, "--measure"], [STEPS.play, "--play"], [STEPS.say, "--say"]]) assert.match(of, new RegExp(`- name: ${name}\\n(?: {8}(?:id|if): .+\\n)?\\s*(?: {8}if: .+\\n)? {8}run: exec mise exec -- node "\\$RUNNER_TEMP/own/scripts/repeat-at-rest\\.mjs" ${flag}\\n`));
  assert.match(of, /- name: What came out\n {8}if: always\(\) && steps\.measure\.outcome != 'skipped'\n/);
  assert.doesNotMatch(of.slice(0, of.indexOf("- name: What came out")), / if:/, "nothing before it runs after a failure");
});
