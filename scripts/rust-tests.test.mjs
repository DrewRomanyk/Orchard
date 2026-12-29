// Guards rights: a test that did not run or hangs never passes
// node --test scripts/rust-tests.test.mjs
// What rust-tests.mjs does with programs that speak like tests of Rust, and a stand-in for cargo.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { failedByThemselves, failedTests } from "./what-ran.mjs";

let root, atMetadata, before;
beforeEach(() => {
  atMetadata = "true";
  before = [];
  root = realpathSync(mkdtempSync(join(tmpdir(), "orchard-rust-tests-")));
  mkdirSync(join(root, "bin"));
});
afterEach(() => rmSync(root, { recursive: true }));

const program = (path, text) => {
  writeFileSync(path, "#!/bin/sh\n" + text);
  chmodSync(path, 0o755);
};

/** From here on rust-tests.mjs goes by a clock that stands still until one of its programs moves it, because on a busy
 * computer Node alone can take seconds to start. `on` is the line of shell that moves it on by so many milliseconds,
 * and `limits` has how many each limit was set for. */
function playClock() {
  const [clock, set, file] = ["clock", "limits", "clock.mjs"].map(name => join(root, name));
  const begins = 1_000_000, reset = () => writeFileSync(clock, String(begins));
  reset();
  writeFileSync(file, `import { appendFileSync, readFileSync } from "node:fs";
    const now = Date.now = () => Number(readFileSync(${JSON.stringify(clock)}, "utf8"));
    globalThis.setTimeout = (act, after) => {
      appendFileSync(${JSON.stringify(set)}, after + "\\n");
      const due = now() + after, timer = setInterval(() => {
        if (now() < due) return;
        clearInterval(timer);
        act();
      }, 5);
      return timer;
    };`);
  before = ["--import", pathToFileURL(file).href];
  // In one step, so that nobody reads an empty file.
  const limits = () => readFileSync(set, "utf8").trim().split("\n").map(Number);
  return { begins, reset, limits, on: by => `echo $(($(cat "${clock}") + ${by})) > "${clock}.new"; mv "${clock}.new" "${clock}"` };
}

/** The file of a program as rust-tests.mjs names it. */
const source = name => relative(fileURLToPath(new URL("../", import.meta.url)), join(root, name + ".rs"));

/** `tests` has a line of shell for each test. It ends with 0 if the test passes. */
function run(programs, ...more) {
  const built = [{ executable: join(root, "orchard"), profile: { test: false } }];
  program(join(root, "orchard"), "exit 0");
  for (const [name, tests] of Object.entries(programs)) {
    const executable = join(root, name), names = Object.keys(tests);
    program(executable, `case "$*" in
      "--list --format terse") printf '%s: test\\n' ${names.join(" ")} asleep; exit 0 ;;
      "--list --format terse --ignored") echo "asleep: test"; exit 0 ;;
    esac
    echo "$2" >> "${root}/order"
    case "$2" in
      ${Object.entries(tests).map(([name, does]) => `${name}) (${does}) ;;`).join("\n")}
      *) echo "test result: ok. 0 passed; 0 failed;"; exit 0 ;;
    esac
    if [ $? = 0 ]; then echo "test result: ok. 1 passed; 0 failed;"; else echo "test result: FAILED. 0 passed; 1 failed;"; exit 101; fi\n`);
    built.push({ executable, profile: { test: true }, target: { name, src_path: join(root, name + ".rs") }, manifest_path: join(root, "Cargo.toml") });
  }
  writeFileSync(join(root, "built"), built.map(one => JSON.stringify(one)).join("\n"));
  program(join(root, "bin/cargo"), `case "$1" in metadata) ${atMetadata}
 echo '{"target_directory": "${root}/target"}' ;; test) cat "${root}/built" ;; esac`);
  const args = [fileURLToPath(new URL("rust-tests.mjs", import.meta.url)), ...more, "--", "--workspace"];
  const env = { ...process.env, HOME: root, PATH: join(root, "bin") + delimiter + process.env.PATH };
  const { status, stdout, stderr } = spawnSync(process.execPath, [...before, ...args], { env, encoding: "utf8" });
  return { status, said: stdout + stderr };
}

test("one that fails is named with what it said, and the others are counted", () => {
  const { status, said } = run({ one: { good: "echo quiet", bad: "echo why it broke; false" }, two: { fine: "true" } });
  assert.equal(status, 1);
  assert.match(said, /^test bad \.\.\. FAILED\n---- one bad stdout ----\nwhy it broke$/m);
  assert(said.indexOf("Failed just now: one bad\n") >= 0 && said.indexOf("Failed just now: ") < said.indexOf("test bad ... FAILED"), "as soon as it did");
  assert.match(said, /^failures:\n {4}one bad$/m);
  assert.doesNotMatch(said, /quiet/);
  assert.deepEqual(said.match(/^test result: .*?ignored/gm), ["test result: FAILED. 2 passed; 1 failed; 2 ignored"]);
});

test("one that hangs is stopped after its time and has failed, and the others go on", () => {
  const clock = playClock();
  // Again and again, because the first time can come before its limit begins to count.
  const hangs = `echo began; for n in $(seq 600); do ${clock.on(1000)}; sleep 0.05; done; touch "${root}/over"`;
  const { status, said } = run({ one: { good: "true", hangs } }, "--limit", "1", "--at-once", "1", "--times", "2", "--write", join(root, "written.json"));
  assert.equal(status, 1);
  assert.match(said, /^began\nIt did not end within 1 s, so it was stopped\.$/m);
  assert.match(said, /^failures:\n {4}one hangs$/m);
  assert(!existsSync(join(root, "over")), "it was stopped, and did not end by itself");
  assert.deepEqual(clock.limits(), [1000, 1000, 1000, 1000]);
  const { isWhole, files } = JSON.parse(readFileSync(join(root, "written.json"), "utf8"));
  assert.deepEqual([isWhole, Object.values(files)], [true, [{ ran: 4, wrong: 2, failed: ["hangs"] }]]);
});

test("one that passes says why it was not tried, and all it said if somebody wants that", () => {
  const programs = { one: { good: "echo 'Not tried: no systemd here'; echo quiet" } };
  const { status, said } = run(programs);
  assert.equal(status, 0);
  assert.match(said, /^---- one good stdout ----\nNot tried: no systemd here$/m);
  assert.doesNotMatch(said, /quiet/);
  assert.match(run(programs, "--verbose").said, /quiet/);
});

test("one that dies does not pass, also after its last word, and neither does one that never ran", () => {
  const never = "true); echo 'test result: ok. 0 passed; 0 failed;'; exit 0; (true";
  const late = "true); echo 'test result: ok. 1 passed; 0 failed;'; exit 3; (true";
  const { status, said } = run({ one: { dies: "true); kill -9 $$; (true", late, never, fine: "true" } });
  assert.equal(status, 1);
  assert.match(said, /It ended with SIGKILL\./);
  assert.match(said, /^test result: FAILED\. 1 passed; 3 failed/m);
});

test("what took the longest last time comes first, and nothing stays behind", () => {
  const programs = { one: { short: "true", long: "sleep 0.3", middle: "true" }, two: { left_out: "false" } };
  assert.equal(run(programs, "--at-once", "1", "--without", "two").status, 0);
  const last = join(root, ".cache/orchard/rust-tests.json"), took = JSON.parse(readFileSync(last, "utf8"));
  assert.deepEqual(Object.keys(took).sort(), ["one long", "one middle", "one short"]);
  assert(took["one long"] >= 0.3, `${took["one long"]}`);
  // Made up, because a busy computer can take longer to start a program than two of them differ.
  writeFileSync(last, JSON.stringify({ "one short": 1, "one long": 3, "one middle": 2 }));
  rmSync(join(root, "order"));
  run(programs, "--at-once", "1", "--without", "two");
  assert.deepEqual(readFileSync(join(root, "order"), "utf8").trim().split("\n"), ["long", "middle", "short"]);
  assert.deepEqual(readdirSync(join(root, "target/tmp")), []);
});

test("only one test of the demo runs at a time, all of them run, and the others go on beside it", () => {
  // The first one stays until the other one was there beside it, so nothing has to come in time.
  const waits = one => `until [ -e "${root}/${one}" ]; do sleep 0.02; done`;
  const demo = `mkdir "${root}/demo" && { ${waits("seen")}; sleep 0.1; rmdir "${root}/demo"; }`;
  const { status, said } = run({ one: { a_new_demo: demo, the_demo_ends: demo, demo_again: demo, beside: `${waits("demo")}; touch "${root}/seen"` } }, "--at-once", "4", "--limit", "60");
  assert.equal(status, 0, said);
  assert.match(said, /^test result: ok\. 4 passed; 0 failed/m);
});

test("with an end what somebody named first comes first, what finds no time is named, and one that began runs each time", () => {
  const report = join(root, "report");
  const programs = { one: { a: "true", b: "true" }, two: { long: "true", short: "true", other: "true" } }, last = join(root, ".cache/orchard/rust-tests.json");
  mkdirSync(join(root, ".cache/orchard"), { recursive: true });
  const clock = playClock();
  const until = (seconds, ...more) => {
    clock.reset();
    writeFileSync(last, JSON.stringify({ "one a": 2, "one b": 1, "two long": 100, "two short": 0.1, "two other": 0.2 }));
    rmSync(join(root, "order"), { force: true });
    const { status, said } = run(programs, "--at-once", "1", "--until", String(clock.begins + seconds * 1000), "--only", `${source("two")} short`, "--only", source("one"), "--only", source("two"), "--write", report, ...more);
    return { status, said, order: existsSync(join(root, "order")) ? readFileSync(join(root, "order"), "utf8").trim().split("\n") : [], ...JSON.parse(readFileSync(report, "utf8")) };
  };
  const { status, said, order, late } = until(60);
  assert.equal(status, 0, said);
  assert.deepEqual([order, late], [["short", "a", "b", "other"], [{ source: source("two"), name: "long", rank: 2 }]]);
  assert.match(said, /^No time for 1 tests:\n {4}two long$[^]*^test result: ok\. 4 passed; 0 failed; 2 ignored; 0 measured; 1 filtered out/m);
  // The first one takes all the time there is, and still runs as often as it has to.
  programs.two.short = clock.on(900);
  const often = until(0.9, "--times", "3");
  assert.deepEqual([often.order, often.late.length], [["short", "short", "short"], 4]);
  assert.deepEqual(until(-1).order, []);
  assert.deepEqual(until(-1, "--always", "1").order, ["short"], "what the change touched runs anyway");
  const { untried } = until(60, "--only", `${source("one")} only_elsewhere`);
  assert.deepEqual([until(60).untried, untried], [[], [{ source: source("one"), name: "only_elsewhere" }]], "one that this computer does not run by itself");
});

test("only what is marked runs for a Mac, the others are counted, and a mark for nothing fails", () => {
  const mark = '#[cfg_attr(on_a_mac_too, doc = "Why")]\n#[test]\n';
  const programs = { one: { marked: "true", other: "false" }, whole: { any: "true" }, none: { third: "false" } };
  writeFileSync(join(root, "one.rs"), `${mark}fn marked() {}\n#[test]\nfn other() {}\n`);
  writeFileSync(join(root, "whole.rs"), '#![cfg_attr(on_a_mac_too, doc = "Why")]\n#[test]\nfn any() {}\n');
  const { status, said } = run(programs, "--mac");
  assert.equal(status, 0, said);
  assert.match(said, /^test result: ok\. 2 passed; 0 failed; 3 ignored; 0 measured; 2 filtered out/m);
  assert.equal(run(programs).status, 1, "without --mac all of them run");
  writeFileSync(join(root, "one.rs"), `${mark}fn gone() {}\n${mark}fn marked() {}\n`);
  const again = run(programs, "--mac");
  assert.equal(again.status, 1);
  assert.match(again.said, /^Marked for a Mac, but no test .*:\n {4}.*one\.rs, gone$/m);
  assert.match(again.said, /^test result: FAILED\. 2 passed; 0 failed/m);
});

test("only what somebody names runs, as often as they say, and a file says which failed", () => {
  const programs = { one: { "way::a": "true", "way::b": "false", other: "false" }, two: { fine: "true" }, three: { bad: "false" } };
  const report = join(root, "report");
  const { status, said } = run(programs, "--only", `${source("one")} way::a`, "--only", source("two"), "--times", "3", "--write", report);
  assert.equal(status, 0, said);
  assert.match(said, /^test result: ok\. 6 passed; 0 failed/m);
  assert.deepEqual(JSON.parse(readFileSync(report, "utf8")), { isWhole: true, files: { [source("one")]: { ran: 3, wrong: 0, failed: [] }, [source("two")]: { ran: 3, wrong: 0, failed: [] } } });
  assert.equal(run(programs, "--only", `${source("one")} way::*`, "--times", "2", "--write", report).status, 1);
  assert.deepEqual(JSON.parse(readFileSync(report, "utf8")).files, { [source("one")]: { ran: 4, wrong: 2, failed: ["way::b"] } });
  const gone = run(programs, "--only", `${source("one")} gone`);
  assert.deepEqual([gone.status, /^Not tried: one gone is no test/m.test(gone.said)], [0, true]);
  const nowhere = run(programs, "--only", "nowhere.rs");
  assert.match(nowhere.said, /Cargo built no program of tests from nowhere\.rs/);
  assert.equal(nowhere.status, 1);
});

test("something that a test leaves behind holds nothing up, and the programs are there for it", () => {
  const { status, said } = run({ one: { good: `sleep 60 & echo $! > "${root}/pid"; [ -x "$ORCHARD_OWN_PROGRAMS/orchard" ]` } });
  assert.equal(status, 0, said);
  // This fails if it has ended, so the end came before it.
  process.kill(Number(readFileSync(join(root, "pid"), "utf8")));
});

test("no test at all is no pass, and a named program without one is told", () => {
  assert.equal(run({}).status, 1);
  assert.equal(run({ linux: {} }).status, 1);
  const { status, said } = run({ linux: {}, one: { bad: "false" } }, "--", "--test", "linux");
  assert.equal(status, 1);
  assert.match(said, /^Not tried: linux has no test/m);
  assert.equal(run({ linux: {} }, "--", "--test", "linux").status, 0);
});

test("whoever stops it reads which ones still ran, and nothing of them goes on", () => {
  const hangs = `echo so far; { sleep 60; touch "${root}/over"; } & echo $! > "${root}/pid"; kill -TERM $PPID; wait`;
  const { status, said } = run({ one: { hangs, never: "true" } }, "--at-once", "1", "--write", join(root, "report"));
  assert.equal(status, 1);
  assert.match(said, /^so far\nIt still ran after [\d.]+ s, when SIGTERM came\.$/m);
  assert.match(said, /^SIGTERM stopped this\. 1 never began\. These still ran:\n {4}one hangs$/m);
  assert.deepEqual([failedTests(said), failedByThemselves(said)], [["hangs"], []], "a signal is no failure of the test");
  assert.match(said, /^test result: FAILED\. 0 passed; 1 failed/m);
  assert.equal(JSON.parse(readFileSync(join(root, "report"), "utf8")).isWhole, false);
  // It has its signal by now, but on a busy computer it can need a moment to go. Left alone it says that it came to its end.
  const pid = readFileSync(join(root, "pid"), "utf8").trim(), isThere = () => {
    const { stdout, error } = spawnSync("ps", ["-o", "stat=", "-p", pid], { encoding: "utf8" });
    assert.ifError(error);
    // A dead one that nobody cleared away yet is a Z.
    return /^[^Z\s]/.test(stdout);
  };
  while (isThere()) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  assert(!existsSync(join(root, "over")), "it was stopped, and did not end by itself");
});

test("the times of last time can be missing, empty or impossible to keep", () => {
  const cache = join(root, ".cache/orchard");
  mkdirSync(cache, { recursive: true });
  writeFileSync(join(cache, "rust-tests.json"), "null");
  assert.equal(run({ one: { good: "true", fine: "true" } }).status, 0);
  rmSync(join(root, ".cache"), { recursive: true });
  writeFileSync(join(root, ".cache"), "");
  const { status, said } = run({ one: { good: "true", bad: "false" } });
  assert.equal(status, 1);
  assert.match(said, /^test result: FAILED\. 1 passed; 1 failed/m);
  assert.match(said, /could not be kept for the next time/);
});

test("a program that another build replaces is waited for", () => {
  atMetadata = `mv "${root}/orchard" "${root}/away"; (sleep 0.3; mv "${root}/away" "${root}/orchard") > /dev/null 2>&1 &`;
  assert.equal(run({ one: { good: '[ -x "$ORCHARD_OWN_PROGRAMS/orchard" ]' } }).status, 0);
});

test("the shares of several computers have each test once, and say of all of them what there was", () => {
  const programs = { one: { a: "true", b: "true", c: "true" }, two: { a: "true", d: "false" } }, report = join(root, "written.json");
  const all = ["one a", "one b", "one c", "two a", "two d"].map(one => one.split(" ")).map(([name, test]) => `${source(name)} ${test}`), ran = [], ignored = [];
  for (const at of [1, 2, 3]) {
    const { status, said } = run(programs, "--part", `${at}/3`, "--write", report, "--verbose"), { share } = JSON.parse(readFileSync(report, "utf8"));
    assert.deepEqual([share.all, share.late, status], [all, [], share.ran.includes(all[4]) ? 1 : 0], "the same list in each, whatever its share is");
    ran.push(...share.ran);
    ignored.push([Number(/(\d+) ignored; 0 measured/.exec(said)[1]), said.match(/^---- .+ ignored ----$/gm)]);
  }
  assert.deepEqual(ran.sort(), all);
  assert.deepEqual(ignored, [[2, ["---- one asleep ignored ----", "---- two asleep ignored ----"]], [0, null], [0, null]], "or their sum would count them once for each part");
  // One that passed without being tried is named with its program, as strict.mjs names those, and one that failed is not.
  run({ one: { a: "echo 'Not tried: no systemd here'", b: "true", c: "echo 'Not tried: x'; false" } }, "--part", "1/1", "--write", report);
  assert.deepEqual(JSON.parse(readFileSync(report, "utf8")).share.untried, ["one a"]);
  // With more computers than tests one has nothing to do, and that is no failure.
  const empty = run({ one: { a: "true" } }, "--part", "2/2", "--write", report);
  assert.deepEqual([empty.status, JSON.parse(readFileSync(report, "utf8")).share], [0, { all: [all[0]], ran: [], late: [], untried: [] }]);
  assert.equal(run({ one: { a: "true" } }, "--part", "3/2").status, 1);
  // One that found no time for its repeats is named and did not run.
  run({ one: { a: "true" } }, "--only", source("one"), "--part", "1/1", "--until", "0", "--write", report);
  assert.deepEqual(JSON.parse(readFileSync(report, "utf8")).share, { all: [all[0]], ran: [], late: [all[0]], untried: [] });
});

test("the tests with #[ignore] run only for whoever asks for them, and then nothing else does", () => {
  const programs = { one: { a: "false", asleep: "echo here" } }, report = join(root, "written.json");
  const { status, said } = run(programs, "--by-hand", "--only", source("one"), "--write", report, "--verbose");
  assert.equal(status, 0, said);
  assert.match(said, /^test result: ok\. 1 passed; 0 failed; 0 ignored; 0 measured/m);
  assert.match(said, /^---- one asleep stdout ----$/m);
  assert.deepEqual(JSON.parse(readFileSync(report, "utf8")).files[source("one")], { ran: 1, wrong: 0, failed: [] });
  assert.match(run({ one: { a: "true", asleep: "[ \"$4\" = --ignored ]" } }, "--by-hand").said, /ok\. 1 passed/, "or the program would leave it out");
  const red = run({ one: { a: "true", asleep: "echo 'Not tried: no systemd'; false" } }, "--by-hand");
  assert.equal(red.status, 1);
  assert.match(red.said, /Not tried: no systemd/);
  assert.equal(run({ one: { a: "true", b: "true" } }, "--only", `${source("one")} b`, "--by-hand").status, 1, "none of them has the name");
});

test("what another computer built runs here without Cargo", () => {
  run({ one: { a: "true" } });
  const built = readFileSync(join(root, "built"), "utf8").split("\n").map(line => JSON.parse(line)), file = join(root, "built.json");
  writeFileSync(file, JSON.stringify({ rust: built }));
  atMetadata = "exit 1;";
  writeFileSync(join(root, "built"), "");
  // Its programs lie in the folder of this test, and what it keeps between runs in this copy, where a build would keep it too.
  const { status, said } = run({}, "--built", file, "--only", source("one"));
  assert.equal(status, 0, said);
  assert.match(said, /^test result: ok\. 1 passed/m);
});

test("the demos get separate computers before the other tests fill them, with each copy still played", () => {
  const report = join(root, "share.json"), names = ["a", "b", "c_demo", "d", "e_demo", "f", "new_demo"];
  const key = name => `${source("one")} ${name}`, weights = join(root, "weights");
  writeFileSync(weights, JSON.stringify({ [key("a")]: 100, [key("c_demo")]: 40, [key("e_demo")]: 30 }));
  before = ["--import", "data:text/javascript," + encodeURIComponent(`process.env.ORCHARD_WEIGHTS = ${JSON.stringify(weights)}`)];
  for (const at of [1, 2]) {
    const programs = { one: Object.fromEntries((at === 1 ? names : names.toReversed()).map(name => [name, "true"])) };
    const { status, said } = run(programs, "--part", `${at}/2`, "--times", "5", "--write", report);
    assert.equal(status, 0, said);
    const wanted = at === 1 ? ["b", "c_demo", "d", "f"] : ["a", "e_demo", "new_demo"];
    assert.deepEqual(JSON.parse(readFileSync(report, "utf8")).share.ran.sort(), wanted.flatMap(name => Array(5).fill(key(name))));
    assert.deepEqual(readFileSync(join(root, "order"), "utf8").trim().split("\n").sort(), wanted.flatMap(name => Array(5).fill(name)));
    rmSync(join(root, "order"));
  }
});

test("a fresh computer starts the long tests first and reports the time of each", () => {
  const report = join(root, "share.json"), long = "a_new_demo_removes_only_the_folders_of_demos_that_are_gone";
  const { status, said } = run({ "seven-steps": { short: "true", [long]: "true" } }, "--at-once", "1", "--part", "1/1", "--write", report);
  assert.equal(status, 0, said);
  assert.deepEqual(readFileSync(join(root, "order"), "utf8").trim().split("\n"), [long, "short"]);
  const { share } = JSON.parse(readFileSync(report, "utf8"));
  assert.deepEqual(Object.keys(share.times).sort(), share.ran.sort());
});
