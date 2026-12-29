// Guards rights: a check is green only if what it has to run did pass
// node --test scripts/check.test.mjs
// What check.mjs would run on each system, and what it makes of how its steps end. It really runs nothing here.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after as atEnd, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { gaps, partsOf, result } from "./github/parts.mjs";
import { ALSO_ON_A_MAC } from "./on-a-mac.mjs";
import { hidesSkipped, skippedIn } from "./what-ran.mjs";
import { whatToCheck } from "./what-to-check.mjs";

const here = fileURLToPath(new URL("../", import.meta.url));
// These tests run inside a check themselves, whose settings are not theirs.
const { ORCHARD_PAGES_ON: _1, ORCHARD_OTHERS_ON: _2, ORCHARD_PAGE_IS_BUILT: _3, RUST_TEST_THREADS: _4, ORCHARD_IN_LANE: _5, CARGO_BUILD_JOBS: _6, CARGO_TARGET_DIR: _7, CARGO_BUILD_BUILD_DIR: _8, ORCHARD_AT_GITHUB: _9, ...own } = process.env;
let root;
const git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", "-c", "commit.gpgSign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" });

/** A copy of what stands in this folder now, so that a test can change a file. */
before(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "orchard-check-")));
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: here, encoding: "utf8", maxBuffer: 1 << 28 }).split("\0").filter(Boolean);
  for (const file of new Set(files.map(file => file.split("/")[0]))) {
    if (["node_modules", "target"].includes(file)) continue;
    cpSync(join(here, file), join(root, file), { recursive: true, filter: from => !/\/(node_modules|target|dist|\.generated)$/.test(from) });
  }
  // So that these tests hold whatever the real one is called.
  writeFileSync(join(root, "scripts/trunk.mjs"), readFileSync(join(root, "scripts/trunk.mjs"), "utf8").replace(/TRUNK = "\w+"/, 'TRUNK = "next"'));
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "--message", "Before");
  // As if the packages were installed.
  mkdirSync(join(root, "web/node_modules"), { recursive: true });
  writeFileSync(join(root, "web/node_modules/.modules.yaml"), "");
});
atEnd(() => {
  rmSync(root, { recursive: true });
  rmSync(root + "-home", { recursive: true, force: true });
});

function list(system, ...args) {
  const as = `data:text/javascript,Object.defineProperty(process, "platform", { value: "${system}" })`;
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", as, "scripts/check.mjs", "--list", ...args], { cwd: root, encoding: "utf8", env: own });
  const [steps, leftOut = ""] = stdout.split("\nLeft out, so this is not the whole suite:\n");
  return { status, stderr, said: stdout, leftOut, steps: Object.fromEntries([...steps.matchAll(/^would run {2}(.+?): (?=\S*(?:node|cargo|uv|env|pnpm) )(.+)$/gm)].map(([, name, command]) => [name, command])) };
}
/** With a file that differs, and as it was again afterwards. */
const changed = (system, ...files) => compared(system, files, "--changed", "HEAD");
/** By a blank line, which makes no change strict, or by a line of `text`. */
function compared(system, files, ...args) { return comparedBy("\n", system, files, ...args); }
function comparedBy(text, system, files, ...args) {
  for (const file of files) appendFileSync(join(root, file), text);
  try {
    return list(system, ...args);
  } finally {
    git("checkout", "--quiet", ".");
  }
}

test("a Mac's part has the marked tests, the compiler and Safari's engine, and counts what it leaves out", () => {
  const { steps, leftOut, status } = list("darwin", "--mac");
  assert.equal(status, 0);
  assert.match(steps["Rust: the Mac's part"], / --mac -- --workspace --lib .*--test killed-host /);
  assert.doesNotMatch(steps["Rust: the Mac's part"], /--test (one-tap|answer-once) /);
  assert.match(steps["Rust: lint"], /--workspace --all-targets/);
  assert.match(steps["Browser: test:panel --grep @mac"], /@mac /);
  assert.deepEqual([steps["Rust: the tests"], steps.Web, steps.Contracts], [undefined, undefined, undefined]);
  assert.match(leftOut, /About \d{3,} tests of Rust that have no mark[^]* one-tap \d+/);
  for (const name of ["Contracts", "Web", "Skill pack", "The own tests of the kinds"]) assert(leftOut.includes(name), name);
});

const OTHERWISE = "Script: what a Mac does otherwise", CHECK = "scripts/check.test.mjs", MERGE = "scripts/merge.test.mjs";
test("of the two long files of the scripts a Mac's part has only what is marked, and Linux all of both", () => {
  const where = ({ steps }) => Object.fromEntries([CHECK, MERGE].map(file => [file, Object.keys(steps).filter(name => steps[name].includes(file))]));
  const mac = list("darwin", "--mac"), whole = { [CHECK]: ["Script: choice"], [MERGE]: ["Script: merge"] };
  assert.deepEqual(where(mac), { [CHECK]: [OTHERWISE], [MERGE]: [OTHERWISE] });
  assert(mac.steps[OTHERWISE].includes(`--test-name-pattern=${ALSO_ON_A_MAC.source} ${CHECK} ${MERGE}`), mac.steps[OTHERWISE]);
  assert.match(mac.leftOut, /^ *The tests of scripts\/check\.mjs and scripts\/merge\.mjs without the words "also on a Mac", which Linux runs$/m);
  for (const system of ["darwin", "linux"]) assert.deepEqual(where(list(system)), whole, system);
  // Beside what a change needs, a Mac leaves out nothing that the change itself asks for.
  const rust = "journeys/run-through-a-plugin.rs";
  assert.deepEqual(where(changed("darwin", rust)), { ...whole, [MERGE]: [OTHERWISE] });
  assert.deepEqual(where(changed("darwin", rust, "scripts/lane.mjs")), whole);
});

test("each test of the scripts that has the words for a Mac is one that Node finds by them", () => {
  for (const file of [CHECK, MERGE]) {
    const text = readFileSync(join(here, file), "utf8"), names = [...text.matchAll(/^test\("((?:[^"\\]|\\.)*)"/gm)].map(([, name]) => name);
    const marked = names.filter(name => ALSO_ON_A_MAC.test(name));
    assert(marked.length > 0 && marked.length < names.length / 2, `${file}: ${marked.length} of ${names.length}`);
    assert.deepEqual(names.filter(name => /\bon a mac\W*$/i.test(name) && !marked.includes(name)), [], `${file}: nearly the words`);
  }
});

test("whatever merge.mjs is made of brings its tests to Linux, because a Mac plays only a few of them", () => {
  const parts = new Set(["scripts/merge.mjs"]);
  for (const file of parts) {
    for (const [, name] of readFileSync(join(here, file), "utf8").matchAll(/^import .* from "\.\/([\w-]+\.mjs)";$/gm)) parts.add(`scripts/${name}`);
  }
  assert(parts.size > 7, [...parts].join(", "));
  for (const file of [...parts, MERGE]) assert.equal(whatToCheck([file], () => []).join, true, file);
});

test("only a Mac runs its part, and never together with another choice", () => {
  assert.equal(list("linux", "--mac").status, 2);
  assert.equal(list("darwin", "--mac", "--changed").status, 2);
  assert.equal(list("darwin", "--mac", "--browser").status, 2);
});

test("without a choice a computer runs everything, and Linux names what only a Mac can", () => {
  const [mac, linux] = ["darwin", "linux"].map(system => list(system));
  for (const { steps } of [mac, linux]) assert.doesNotMatch(steps["Rust: the tests"], /--mac|--without/);
  assert(mac.steps["Browser: test:panel"] && !mac.leftOut.includes("The Mac's part"));
  assert.match(linux.leftOut, /^ *The Mac's part\. On a Mac: .*check\.mjs --mac$/m);
});

test("a change of what differs on a Mac is told on Linux, and a Mac runs that part too", () => {
  const files = ["journeys/run-through-a-plugin.rs", "journeys/answer-once.rs"];
  const linux = changed("linux", ...files);
  assert.match(linux.said, /^Because of journeys\/run-through-a-plugin\.rs, this change also needs the Mac's part, .*check\.mjs --mac$/m);
  assert.match(linux.leftOut, /The Mac's part, which this change needs/);
  assert.equal(linux.steps["Rust: the Mac's part"], undefined);
  const { steps, said } = changed("darwin", ...files);
  assert.match(said, /belongs behind the lock/);
  assert.match(steps["Rust: the tests"], /--test run-through-a-plugin --test answer-once|--test answer-once --test run-through-a-plugin/);
  assert.match(steps["Rust: the Mac's part"], / --mac -- .*--test killed-host /);
  assert.doesNotMatch(steps["Rust: the Mac's part"], /run-through-a-plugin/, "it runs already");
  assert(steps["Browser: test:panel --grep @mac"]);
});

test("another change needs no Mac, and nobody says it does", () => {
  for (const system of ["darwin", "linux"]) {
    const { steps, said } = changed(system, "journeys/answer-once.rs");
    assert.deepEqual([steps["Rust: the Mac's part"], /needs the Mac's part|this change needs/.test(said)], [undefined, false], system);
  }
});

/** Runs it with a stand-in for each step. `ends` gives for a part of a command its exit code and its report. */
function run(ends, ...args) {
  return runWith({}, ends, ...args);
}
/**
 * `began` has the command of each step in its order. The code of a step can be the part of another one that has to begin
 * before it ends. After its report `ends` can have what it says. The quick check puts nothing down. `lists` has the
 * tests that Playwright knows, without which it fails as where nothing is installed, and `times` what this computer keeps.
 */
function runWith({ times = {}, lists, ...more }, ends, ...args) {
  // Neither puts down what passed.
  const isQuick = ["--quick", "--changed", "--part", "--plan"].some(one => args.includes(one)), plan = root + "-plan.json", result = root + "-result.json", log = root + "-began";
  writeFileSync(log, "");
  writeFileSync(plan, JSON.stringify(ends));
  rmSync(root + "-home", { recursive: true, force: true });
  mkdirSync(root + "-home/.cache/orchard", { recursive: true });
  for (const [name, text] of Object.entries(times)) writeFileSync(join(root + "-home/.cache/orchard", name), JSON.stringify(text));
  const preload = `data:text/javascript,${encodeURIComponent(`
    import cp from "node:child_process";
    import fs from "node:fs";
    import os from "node:os";
    import { syncBuiltinESMExports } from "node:module";
    const real = cp.spawn, plan = JSON.parse(fs.readFileSync(${JSON.stringify(plan)}, "utf8"));
    Object.defineProperty(process, "platform", { value: "linux" });
    os.cpus = () => Array(Number(process.env.PROCESSORS)).fill({});
    os.availableParallelism = () => Number(process.env.PROCESSORS);
    os.homedir = () => ${JSON.stringify(root + "-home")};
    const run = cp.execFileSync;
    cp.execFileSync = (command, args, options) => {
      if (!args?.includes("--list")) return run(command, args, options);
      if (!process.env.LISTS) throw new Error("no Playwright");
      return JSON.stringify(plays(args));
    };
    /** What Playwright says of these arguments, by the list that a test gives it. */
    function plays(args) {
      const folder = args.some(one => /playwright\\.host|test:host/.test(one)) ? "host" : "browser", places = args.filter(one => one.startsWith("tests/")), after = name => args[args.indexOf(name) + 1];
      const chosen = args.includes("--test-list") && fs.readFileSync(after("--test-list"), "utf8").trim().split("\\n"), times = args.includes("--repeat-each") ? Number(after("--repeat-each")) : 1;
      const some = JSON.parse(process.env.LISTS).filter(one => one.file.startsWith("tests/" + folder + "/")).filter(one => chosen ? chosen.includes("[" + one.project + "] › " + one.file.split("/").slice(2).join("/") + " › " + one.title)
        : (places.length === 0 || places.some(place => place === one.file || place === one.file + ":" + one.line)) && (!args.includes("--project=desktop") || one.project === "desktop"));
      return { config: { rootDir: ${JSON.stringify(root)} + "/web/tests/" + folder, metadata: { actualWorkers: 1 } }, errors: [], suites: [{ title: "", specs: some.flatMap(one => Array(times).fill({ title: one.title, ok: true, file: one.file.split("/").slice(2).join("/"), line: one.line, tests: [{ projectName: one.project, status: "expected", expectedStatus: "passed", results: [{ duration: 1000 }] }] })) }] };
    }
    cp.spawn = (command, args, options) => {
      const line = [command, ...args].join(" ");
      const [, code = 0, report, says = ""] = plan.find(([part]) => line.includes(part)) ?? [];
      fs.appendFileSync(${JSON.stringify(log)}, line + (options.env.ORCHARD_PAGE_IS_BUILT ? " [built]" : "") + (options.env.ORCHARD_AT_GITHUB ? " [knows where]" : "") + (line.includes("cargo test --no-run") ? " [jobs " + (options.env.CARGO_BUILD_JOBS ?? "all") + "]" : "") + "\\n");
      const file = options.env.PLAYWRIGHT_JSON_OUTPUT_FILE ?? line.match(/ --write (\\S+)/)?.[1];
      if (report) fs.writeFileSync(file, JSON.stringify(report));
      else if (process.env.LISTS && / test:(browser|host)( |$)/.test(line)) fs.writeFileSync(file, JSON.stringify(plays(args)));
      const waits = "for (let n = 0; n < 3000; n++) { if (require('fs').readFileSync(" + JSON.stringify(${JSON.stringify(log)}) + ", 'utf8').includes(" + JSON.stringify(code) + ")) process.exit(0); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } process.exit(1)";
      const child = real(process.execPath, ["-e", "process.stdout.write(" + JSON.stringify(says) + ");" + (typeof code === "string" ? waits : "process.exitCode = " + code)], options);
      child.on("exit", () => fs.appendFileSync(${JSON.stringify(log)}, "ended: " + line + "\\n"));
      return child;
    };
    syncBuiltinESMExports();`)}`;
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", preload, "scripts/check.mjs", "--browser", ...(isQuick ? [] : ["--write", result]), ...args], { cwd: root, encoding: "utf8", env: { ...own, PROCESSORS: "16", ...(lists && { LISTS: JSON.stringify(lists) }), ...more } });
  assert(isQuick || existsSync(result), stdout + stderr);
  const began = readFileSync(log, "utf8").trim().split("\n");
  rmSync(log);
  const { passed, ...written } = isQuick ? {} : JSON.parse(readFileSync(result, "utf8"));
  rmSync(plan);
  rmSync(result, { force: true });
  return { status, said: stdout + stderr, began, passed, ...written };
}
const head = () => git("rev-parse", "HEAD").trim();
/** All that a whole check has, as if it had passed on this commit. */
let every;
function everything() {
  if (every) return every;
  const { notRun, failed, passed } = run([["cargo test --locked --workspace --all-features --no-run", 1]]);
  return every = [...new Set([...notRun, ...Object.keys(failed), ...Object.values(passed).flat()])];
}
/** The steps after such a result, with a commit that changes these files in between. */
function goesOn(files, given = { passed: { [head()]: everything() } }, how = file => appendFileSync(join(root, file), "\n")) {
  const from = head(), path = root + "-earlier.json";
  writeFileSync(path, JSON.stringify(given));
  files.forEach(how);
  git("add", ".");
  git("commit", "--quiet", "--allow-empty", "--message", "Repair");
  try {
    return list("linux", "--browser", "--after", path);
  } finally {
    git("reset", "--quiet", "--hard", from);
    rmSync(path);
  }
}
const ALWAYS = ["Repository", "Script: choice", "Format", "Script: Rust tests"];
const names = ({ steps }, ...without) => Object.keys(steps).filter(name => !without.includes(name)).sort();

test("a result names every step and every file of tests, and which of them failed", () => {
  const files = { "crates/core/src/lib.rs": { ran: 1, failed: [] }, "journeys/one-tap.rs": { ran: 2, failed: ["it_breaks"] } };
  const spec = (file, ok) => ({ title: file, specs: [], suites: [{ title: "group", specs: [{ title: "a tap", ok, file }] }] });
  const page = { config: { rootDir: join(root, "web/tests/browser") }, errors: [], suites: [spec("ask.spec.ts", true), spec("asks.spec.ts", false)] };
  const { status, passed, failed, commit, what } = run([["rust-tests.mjs --at-once", 1, { isWhole: true, files }], ["test:browser", 1, page], ["uv run", 1]]);
  assert.deepEqual([status, commit, what, Object.keys(passed)], [1, head(), "the whole", [head()]]);
  const has = passed[head()];
  for (const name of ["Web", "Rust: lint", "Browser: test:host", "crates/core/src/lib.rs", "web/tests/browser/ask.spec.ts"]) assert(has.includes(name), name);
  assert.deepEqual([failed["journeys/one-tap.rs"], failed["web/tests/browser/asks.spec.ts"], failed.Contracts], [["it_breaks"], ["group › a tap"], []]);
  // What is in no report did not run, whatever the program said at its end.
  assert.deepEqual([failed["crates/store/src/lib.rs"], failed["web/tests/browser/work.spec.ts"]], [[], []]);
});

test("a step whose tests cannot be told apart failed with all of them", () => {
  const files = { "crates/core/src/lib.rs": { ran: 1, failed: [] }, "crates/store/src/lib.rs": { ran: 1, failed: ["a"] } };
  for (const [code, report] of [[1, { isWhole: false, files }], [1, undefined], [0, undefined], [0, { isWhole: true, files: { ...files, "crates/new/src/lib.rs": { ran: 1, failed: [] } } }]]) {
    const { status, failed } = run([["rust-tests.mjs --at-once", code, report]]);
    assert.equal(status, 1);
    assert(failed["crates/core/src/lib.rs"], JSON.stringify([code, report]));
  }
});

test("on a computer that is too small to be divided the plugins' steps wait until Rust has ended, also if that failed", () => {
  const isOfPlugins = line => /runners\/(t3-code|omnigent)\/trial/.test(line), isRust = line => /cargo (test|clippy)|rust-tests\.mjs --at-once/.test(line);
  // Lint ends only once a step after theirs began, so without the wait they would begin beside it.
  for (const [ends, rust] of [[[["clippy", "tidy.test.mjs"]], 4], [[["cargo test --locked --workspace --all-features --no-run", 1]], 1]]) {
    const { began } = runWith({ PROCESSORS: "15" }, ends);
    const first = began.findIndex(isOfPlugins);
    assert.equal(began.filter(line => isOfPlugins(line) && !line.startsWith("ended: ")).length, 4);
    assert.equal(began.filter(line => isRust(line) && line.startsWith("ended: ")).length, rust);
    assert(first > began.findLastIndex(isRust), began.join("\n"));
  }
  // With 16 the build ends only once one of them began.
  const { passed } = run([["cargo test --locked --workspace --all-features --no-run", "answers.py"]]);
  assert(passed[head()].includes("Rust: build the tests"));
});
test("on a computer that is too small to be divided every step of a quick check begins, the plugins' after Rust and before the repeats", () => {
  const first = head(), isOfPlugins = line => /runners\/(t3-code|omnigent)\/trial/.test(line);
  appendFileSync(join(root, "journeys/answer-once.rs"), "\n#[test]\nfn one_more() {}\n");
  appendFileSync(join(root, "runners/t3-code/trial/answers.py"), "\n");
  try {
    const { status, said, began } = runWith({ PROCESSORS: "15" }, [], "--quick", first);
    const repeats = began.findIndex(line => line.includes(" --times 5 ")), plugins = began.filter(isOfPlugins);
    assert.equal(status, 0, said);
    assert.equal(plugins.length, 8, began.join("\n"));
    assert(began.findIndex(isOfPlugins) > began.findIndex(line => /^ended: .*rust-tests\.mjs --at-once/.test(line)), began.join("\n"));
    assert(repeats > began.findLastIndex(isOfPlugins), began.join("\n"));
  } finally {
    git("checkout", "--quiet", ".");
  }
});

// The name of a step can list every program that a change touches, and a file system takes 255 characters.
test("a quick check of a change in many programs ends, although the names of its steps are long", () => {
  const first = head(), files = git("ls-files", "journeys/*.rs").trim().split("\n");
  for (const file of files) appendFileSync(join(root, file), "\n");
  try {
    const { status, said, began } = run([], "--quick", first);
    assert.equal(status, 0, said);
    assert.match(began.join("\n"), /^cargo clippy .*one-tap/m);
  } finally {
    git("checkout", "--quiet", ".");
  }
});

const LANE = { ORCHARD_PAGES_ON: "0-5", ORCHARD_OTHERS_ON: "6-13" };
const isOfPages = line => /test:(browser|panel)|web\/scripts\/check/.test(line), isOfHost = line => / test:host /.test(line);
test("in the lane the page tests run beside the Rust tests, on processors of their own and one after the other", () => {
  // The Rust tests end only once the last of the page tests began.
  const began = runWith(LANE, [["rust-tests.mjs --at-once", "test:panel"]]).began.filter(line => !line.startsWith("ended: "));
  for (const line of began.filter(line => !isOfHost(line))) assert(line.startsWith(`taskset -c ${isOfPages(line) ? "0-5" : "6-13"} `), line);
  assert.match(began.find(line => line.includes("rust-tests.mjs --at-once")), / --at-once 8 /);
  assert.deepEqual(began.filter(isOfPages).map(line => / (web\/scripts|test:\w+)/.exec(line)[1]), ["web/scripts", "test:browser", "test:panel"]);
  for (const line of began.filter(line => line.includes(" test:"))) assert.match(line, / --reporter list,json --workers 4 --output \S+ \[built\]$/);
  // While one of them reads the page, no other one may build it.
  assert.match(began[0], / env -u ORCHARD_PAGE_IS_BUILT pnpm --dir web built /);
  const { notRun } = runWith(LANE, [["web built", 1]]);
  for (const name of ["journeys/one-tap.rs", "Browser: test:host", "Web"]) assert(notRun.includes(name), name);
});

test("in the lane the side that is free first takes the page tests against a real Host, with its processors", () => {
  // Each time the last step of the other side ends only once they began.
  for (const [last, processors, isOwn] of [["rust-tests.mjs --at-once", "0-5", isOfPages], ["test:panel", "6-13", line => !isOfPages(line)]]) {
    // Cargo's build and all else of its side end before the pages do, and the pages' last step outlives the scripts' tests, as in a real check.
    const { began } = runWith(LANE, [[last, " test:host"], ["test:browser", "rust-tests.mjs --at-once"], ["test:panel", "scripts/merge.test.mjs"]]);
    const at = began.findIndex(isOfHost), before = began.slice(0, at);
    assert.match(began[at], new RegExp(`^taskset -c ${processors} pnpm .* --workers 4 --output \\S+ \\[built\\]$`));
    // Its side has nothing left, and what it needs is there.
    assert(!began.slice(at + 1).some(line => !line.startsWith("ended: ") && isOwn(line)), began.join("\n"));
    for (const line of before.filter(line => !line.startsWith("ended: ") && isOwn(line))) assert(before.includes("ended: " + line.replace(/ \[built\]$/, "")), line);
    for (const needs of [/^ended: .* --no-run/, /^ended: .* web built/]) assert(before.some(line => needs.test(line)), String(needs));
  }
});
test("in the lane they also run after a side that failed, and are named if what they need did not come", () => {
  for (const [wrong, processors] of [["test:browser", "0-5"], ["rust-tests.mjs --at-once", "6-13"]]) {
    // The other side ends only once they began.
    const { began, passed } = runWith(LANE, [[wrong, 1], [processors === "0-5" ? "rust-tests.mjs --at-once" : "test:panel", " test:host"]]);
    assert(began.find(isOfHost).startsWith(`taskset -c ${processors} `), began.join("\n"));
    assert(passed[head()].includes("Browser: test:host"), wrong);
  }
  const { began, notRun } = runWith(LANE, [["web built", 1]]);
  assert.deepEqual([began.some(isOfHost), notRun.includes("Browser: test:host")], [false, true]);
  // One test that does not compile hides nothing here, because they build their Host themselves.
  const broken = runWith(LANE, [["--all-features --no-run", 1]]);
  assert(broken.began.findIndex(isOfHost) > broken.began.findIndex(line => /^ended: .* --no-run/.test(line)));
  assert(broken.notRun.includes("journeys/one-tap.rs") && broken.passed[head()].includes("Browser: test:host"));
});
test("in the lane a quick check of the page and of Rust comes to its end, also with what runs last", () => {
  const first = head();
  appendFileSync(join(root, "journeys/answer-once.rs"), "\n#[test]\nfn one_more() {}\n");
  // So both sides have something that runs last.
  for (const folder of ["host", "browser"]) appendFileSync(join(root, `web/tests/${folder}/ask.spec.ts`), "\ntest(\"one more\", () => {});\n");
  try {
    const { status, said, began } = runWith(LANE, [], "--quick", first);
    assert.equal(status, 0, said);
    const at = part => began.findIndex(line => part.every(one => line.includes(one)));
    const [once, often, rust] = [at([" test:host "]), at([" test:host ", "--repeat-each"]), at(["--times 5"])];
    assert(once >= 0 && rust > once && often > once, began.join("\n"));
  } finally {
    git("checkout", "--quiet", ".");
  }
});

test("each step with page tests has a folder of its own, or the next one takes away what the last one says about its failures", () => {
  for (const more of [{}, LANE]) {
    const steps = runWith(more, []).began.filter(line => / test:(browser|host|panel) /.test(line) && !line.startsWith("ended: "));
    const folders = steps.map(line => / --output test-results\/([\w-]+)( |$)/.exec(line)?.[1]);
    assert.deepEqual(folders.toSorted(), ["Browser-test-browser", "Browser-test-host", "Browser-test-panel"], steps.join("\n"));
  }
});
test("outside of the lane the page tests run alone, also on a Mac", () => {
  const { began } = run([]);
  const first = began.findIndex(line => /^pnpm .* test:browser/.test(line));
  assert(first > 0 && began.slice(0, first).filter(line => line.startsWith("ended: ")).length === first / 2, "all that began before them had ended");
  assert(!began.some(line => /taskset|--workers|\[built\]/.test(line)));
});

const NOT_NAMED = "web/tests/browser/search.spec.ts", HELD = "journeys/answer-once.rs", MAY = "web/tests/browser/settings.spec.ts";
/** What Playwright writes about these tests, each with how it ended on which screen. */
const pageReport = (tests, more = {}) => ({ config: { rootDir: join(root, "web/tests") }, errors: [], ...more, suites: tests.map(([file, title, status, project = "phone"]) => ({ title: file, suites: [{ title: "group", specs: [{
  title, file: file.slice("web/tests/".length), ok: status !== "unexpected",
  tests: [{ projectName: project, status, expectedStatus: "passed", results: [{ errors: status === "unexpected" ? [{ message: "\u001b[31mError: it broke\u001b[39m\nat the end" }] : [] }] }],
}] }] })) });
const rustReport = (files, more = {}) => ({ isWhole: true, files: Object.fromEntries(files.map(([file, failed = [], ran = 1]) => [file, { ran, wrong: failed.length, failed }])), ...more });
/**
 * A whole check in which everything passes but one test of the page or of Rust. `tries` and `rustTries` have how the next
 * runs of it end. `changes` is what the joint change brings.
 */
function failsOnce({ page = [[MAY, "a (tap)", "unexpected"]], rust = [], pageMore, tries = [0, 5], rustTries = [0, 5], changes = "README.md", known = { open: [], seen: [] }, flags = ["--joint"], ends = [], more = {}, earlier, test: its = [MAY, "a (tap)"], file = [0, pageReport([[...its, "expected"]])] } = {}) {
  const all = everything(), first = head(), path = root + "-known.json", before = root + "-before.json";
  const pages = all.filter(name => /^web\/tests\/browser\/[\w-]+\.spec\.ts$/.test(name)), programs = all.filter(name => name.endsWith(".rs"));
  const triesOf = ([code, passed, wrong = 0, given = {}]) => [code, pageReport([...Array(passed).fill([...its, "expected"]), ...(given.both ? Array(passed).fill([...its, "expected", "desktop"]) : []), ...Array(wrong).fill([...its, "unexpected"])], given)];
  git("update-ref", "refs/remotes/origin/next", first);
  appendFileSync(join(root, changes), "\n");
  git("commit", "--quiet", "--all", "--message", "A change");
  if (known) writeFileSync(path, JSON.stringify(known));
  if (earlier) writeFileSync(before, JSON.stringify(earlier(first, all)));
  try {
    return runWith(more, [...ends, [" --grep ", ...triesOf(tries)], ["--workers 1 --output test-results/again", ...file], [" --limit ", rustTries[0], rustReport([[HELD, Array(rustTries[2] ?? 0).fill("it_breaks"), rustTries[1] + (rustTries[2] ?? 0)]])],
      ["rust-tests.mjs --at-once", rust.length > 0 ? 1 : 0, rustReport(programs.map(file => [file, rust.filter(([its]) => its === file).map(([, name]) => name)]))],
      ["test:browser", page.length > 0 ? 1 : 0, pageReport([...pages.map(file => [file, "good", "expected"]), ...page], pageMore)],
      ["--reporter", 0, pageReport([])]], ...flags, ...(known ? ["--known", path] : []), ...(earlier ? ["--after", before] : []));
  } finally {
    git("reset", "--quiet", "--hard", first);
    git("update-ref", "-d", "refs/remotes/origin/next");
    for (const file of [path, before]) rmSync(file, { force: true });
  }
}

test("a test that failed runs again beside itself once all else has ended, and a joint check says that it failed once, also on a Mac", () => {
  const { status, said, began, failed, notRun, again, passed } = failsOnce();
  assert.equal(status, 0, said);
  const line = began.findIndex(line => line.includes("--grep"));
  assert.equal(began[line], "pnpm --dir web test:browser tests/browser/settings.spec.ts --project=phone --grep  group a \\(tap\\)( @\\S+)*$ --repeat-each 5 --workers 5 --output test-results/again --reporter list,json");
  assert.equal(began.slice(0, line).filter(one => one.startsWith("ended: ")).length, line / 2, "all else had ended");
  assert.equal(began[line + 2], "pnpm --dir web test:browser tests/browser/settings.spec.ts --project=phone --workers 1 --output test-results/again --reporter list,json");
  assert.equal(began.length, line + 4);
  assert.match(said, /^The verdict: passed, with 1 test that failed once$/m);
  assert.match(said, /^once +[\d.]+ s {2}Browser: test:browser$/m);
  assert.match(said, /settings\.spec\.ts › group › a \(tap\) \(phone\)\n {4}Passed 5 of 5\. The load was \d+ when it failed and up to \d+ in the tries.*\n {4}Error: it broke/);
  assert.deepEqual([failed, notRun], [{}, []]);
  assert(Object.values(passed).flat().includes(MAY));
  const [{ commit, tries, load, ...one }] = again;
  assert.deepEqual(one, { file: MAY, name: "group › a (tap)", project: "phone", first: "Error: it broke  at the end", said: "Error: it broke\nat the end", step: "Browser: test:browser", part: MAY, is: "chance" });
  assert.deepEqual([tries, commit.length, Object.keys(load)], [{ of: 5, passed: 5 }, 40, ["then", "again"]]);
});

test("if one try fails, hangs or does not run, the failure is real, also on a Mac", () => {
  for (const [tries, why] of [[[1, 4, 1], /Passed 4 of 5\./], [[0, 4], /Passed 4 of 5\./], [[1, 5], /Passed 4 of 5\. It ended with 1\./], [[0, 0], /Passed 0 of 5\./], [[0, 5, 0, { errors: [{ message: "x" }] }], /Passed 0 of 5\./]]) {
    const { status, said, failed, again } = failsOnce({ tries });
    assert.deepEqual([status, again[0].is, failed[MAY]], [1, "real", ["group › a (tap)"]], said);
    assert.match(said, /^The verdict: FAILED: 1 test failed again, which is real$/m);
    assert.match(said, why);
  }
  // By itself it passes also if one before it in its file left something behind.
  for (const file of [[1, pageReport([[MAY, "a (tap)", "unexpected"]])], [1, pageReport([[MAY, "a (tap)", "expected"]])], [0, pageReport([[MAY, "another", "expected"]])]]) {
    const { status, said, again } = failsOnce({ file });
    assert.deepEqual([status, again[0].is], [1, "real"], said);
    assert.match(said, /Passed 5 of 5\. Its whole file failed when it ran in one process\./);
  }
  const file = join(root, "scripts/chance.mjs"), text = readFileSync(file, "utf8");
  writeFileSync(file, text.replace("{ one: 600, all: 1200 }", "{ one: 2, all: 1200 }"));
  git("commit", "--quiet", "--all", "--message", "A shorter time");
  try {
    // It waits for something that never begins.
    const { status, said } = failsOnce({ tries: ["never", 5] });
    assert.equal(status, 1);
    assert.match(said, /Passed 4 of 5\. It did not end within [12] s\./);
  } finally {
    git("reset", "--quiet", "--hard", "HEAD^");
  }
});

test("a joint check stays red although all tries passed, where a failure by chance is not allowed", () => {
  for (const [how, why] of [
    [{ page: [], rust: [[HELD, "it_breaks"]], more: { RUST_TEST_THREADS: "2" }, rustTries: [0, 6] }, /it is a safety test/],
    [{ changes: MAY }, /it is new or changed here/],
    [{ changes: "web/tests/browser/orchard.ts" }, /orchard\.ts changed, which belongs to it/],
    [{ changes: "Cargo.lock" }, /Cargo\.lock changed, which can reach every test/],
    [{ known: null }, /nobody could read which tests/],
    [{ known: { open: [{ key: `${MAY} › group › a (tap)`, number: 12 }], seen: [] } }, /see #12/],
    [{ flags: [] }, /no check passes with a test that failed/],
    [{ page: [[MAY, "a (tap)", "unexpected"], [MAY, "a (tap)", "unexpected", "desktop"]], tries: [0, 5, 0, { both: true }] }, /it failed on more than one screen/],
  ]) {
    const { status, said, began, again } = failsOnce(how);
    assert.deepEqual([status, again.find(one => one.tries)?.is], [1, "held"], said);
    if (!/screen/.test(why)) assert(!began.some(line => line.includes("--workers 1 ")), "its whole file would change nothing");
    assert.match(said, /^The verdict: FAILED: .*1 test passed in all tries, and still counts$/m);
    assert.match(said, why);
    assert.match(said, /Passed \d+ of \d+\. It counts/);
  }
});

test("a failure that the tests do not explain stays one, whatever the tries say", () => {
  const host = ["web/tests/host/proof.spec.ts", "a proof"], ofHost = more => ({ page: [], test: host, ends: [["test:host --reporter", 1, pageReport([[...host, "unexpected"]], more)]] });
  assert.doesNotMatch(failsOnce(ofHost()).said, /without the name of a test/);
  for (const how of [ofHost({ errors: [{ message: "a worker died" }] }), { page: [[MAY, "a (tap)", "unexpected"], [MAY, "after it", "skipped"]] }, { pageMore: { errors: [{ message: "a worker died" }] } }, { ends: [["web/scripts/check.mjs", 1]] }]) {
    const { status, said } = failsOnce(how);
    assert.equal(status, 1, said);
    assert.match(said, /^The verdict: FAILED: .*1 step failed without the name of a test/m);
  }
  const { status, said, began } = failsOnce({ page: Array.from({ length: 11 }, (_, at) => [MAY, `${at}`, "unexpected"]) });
  assert.equal(status, 1);
  assert(!began.some(line => line.includes("--grep")));
  assert.match(said, /with 11 failures none runs again/);
});

test("in the lane the tries have the processors of their side, and as many copies as those", () => {
  const { began } = failsOnce({ rust: [[HELD, "it_breaks"]], more: LANE, tries: [0, 6], rustTries: [0, 8] });
  assert.match(began.find(line => line.includes("--grep")), /^taskset -c 0-5 pnpm .* --repeat-each 6 --workers 6 /);
  assert.match(began.find(line => line.includes("--limit")), /^taskset -c 6-13 \S+ scripts\/rust-tests\.mjs --at-once 8 --times 8 --limit \d+ --write \S+ --only journeys\/answer-once\.rs it_breaks -- --workspace --all-features/);
});

test("in the lane a page test against a real Host is tried again on the side that it ran on", () => {
  const test = ["web/tests/host/proof.spec.ts", "a proof"];
  for (const [last, processors, times] of [["rust-tests.mjs --at-once", "0-5", 6], ["test:panel", "6-13", 8]]) {
    const { status, began } = failsOnce({ page: [], test, more: LANE, tries: [0, times], ends: [[last, " test:host"], ["test:host --reporter", 1, pageReport([[...test, "unexpected"]])]] });
    assert.equal(status, 1);
    assert.match(began.find(line => line.includes("--grep")), new RegExp(`^taskset -c ${processors} pnpm .* --repeat-each ${times} --workers ${times} `));
  }
});

test("what failed once at an earlier commit is still told when that part does not run again", () => {
  const once = commit => ({ commit, file: NOT_NAMED, name: "b", part: NOT_NAMED, is: "chance", tries: { of: 5, passed: 5 }, load: { then: 9, again: 9 }, first: "Error", said: "Error" });
  const { status, said, again } = failsOnce({ page: [], earlier: (commit, all) => ({ passed: { [commit]: all }, again: [once(commit), { ...once("0".repeat(40)), name: "c" }] }) });
  assert.equal(status, 0, said);
  assert.match(said, /^The verdict: passed, with 1 test that failed once\nFailed once at an earlier commit/m);
  assert.deepEqual(again.map(one => one.name), ["b"]);
});

test("a check that somebody stops ends as a shell says it, and not as one that failed, also on a Mac", async () => {
  mkdirSync(join(root, "slow"));
  const cargo = execFileSync("which", ["cargo"], { encoding: "utf8", env: own }).trim();
  writeFileSync(join(root, "slow/cargo"), `#!/bin/sh\n[ "$1" = metadata ] && exec "${cargo}" "$@"\ntouch "${root}/slow/began"\nexec sleep 64\n`, { mode: 0o755 });
  const child = spawn(process.execPath, ["scripts/check.mjs", "--browser"], { cwd: root, env: { ...own, PATH: `${join(root, "slow")}:${own.PATH}` }, stdio: "ignore" });
  const ends = new Promise(done => child.on("exit", code => done(code)));
  const began = join(root, "slow/began");
  while (!existsSync(began)) await new Promise(done => setTimeout(done, 20));
  child.kill("SIGTERM");
  assert.equal(await ends, 143);
  rmSync(join(root, "slow"), { recursive: true });
});

test("what waited for a step that failed did not run", () => {
  const { notRun } = run([["cargo test --locked --workspace --all-features --no-run", 1]]);
  for (const name of ["Rust: lint", "journeys/one-tap.rs", "crates/host/src/lib.rs"]) assert(notRun.includes(name), name);
});

test("after a repair of one test only its program runs, with what looks at every file", () => {
  const { steps, said } = goesOn(["journeys/answer-once.rs"]);
  assert.deepEqual(names({ steps }, ...ALWAYS), ["Rust: build the tests", "Rust: lint", "Rust: the tests"]);
  assert.match(steps["Rust: the tests"], / --only journeys\/answer-once\.rs -- --workspace --test answer-once --all-features$/);
  assert.match(steps["Rust: build the tests"], /--no-run --locked --workspace --test answer-once --all-features$/);
  assert.match(said, /^Passed on an earlier commit, and nothing since can reach it:\n {2}\w{7}: .*journeys\/one-tap\.rs/m);
  assert.deepEqual(names(goesOn(["web/tests/browser/ask.spec.ts"]), ...ALWAYS), ["Browser: test:browser", "Web"]);
  assert.match(goesOn(["web/tests/browser/ask.spec.ts"]).steps["Browser: test:browser"], /test:browser tests\/browser\/ask\.spec\.ts --reporter/);
  assert.deepEqual(names(goesOn([]), ...ALWAYS), []);
});

test("after a repair everything runs that the difference can reach, also what --changed leaves out", () => {
  const { steps } = goesOn(["crates/core/src/lib.rs"]);
  assert.match(steps["Rust: the tests"], /--only journeys\/killed-host\.rs /);
  assert.doesNotMatch(steps["Rust: the tests"], /--only crates\/runner\//);
  assert(steps["Browser: test:host"] && !steps["Browser: test:browser"] && !steps.Contracts);
  const page = goesOn(["web/src/api/client.ts"], undefined, file => writeFileSync(join(root, file), "")).steps;
  for (const source of ["crates/host/src/lib.rs", "crates/packs/src/lib.rs", "crates/host/tests/contract.rs", "journeys/sign-in.rs"]) assert(page["Rust: the tests"].includes(`--only ${source} `), source);
  assert(!page["Rust: the tests"].includes("--only journeys/one-tap.rs"));
});

test("what failed or did not run runs again, and what an old result does not name", () => {
  const all = everything(), without = name => !["Contracts", "journeys/one-tap.rs", "web/tests/browser/work.spec.ts"].includes(name);
  const { steps } = goesOn(["web/tests/browser/ask.spec.ts"], { passed: { [head()]: all.filter(without) } });
  assert.deepEqual(names({ steps }, ...ALWAYS), ["Browser: test:browser", "Contracts", "Rust: build the tests", "Rust: the tests", "Web"]);
  assert.match(steps["Browser: test:browser"], /tests\/browser\/ask\.spec\.ts tests\/browser\/work\.spec\.ts/);
});

test("after a change of the tools, of the scripts or of a file that nobody knows everything runs", () => {
  const all = names(list("linux", "--browser"));
  for (const file of ["Cargo.lock", "mise.toml", "crates/core/Cargo.toml", "crates/host/build.rs", "scripts/rust-files.mjs", "scripts/tidy.test.mjs", "new.txt"]) {
    assert.deepEqual(names(goesOn([file])), all, file);
  }
});

test("each step is compared with the commit where it ran, not with the last one", () => {
  const first = head(), all = everything();
  appendFileSync(join(root, "contracts/waits/cases.json"), "\n");
  git("commit", "--quiet", "--all", "--message", "Between");
  try {
    // A result that would be wrong: nobody ran the contracts after they changed.
    const { steps } = goesOn([], { passed: { [first]: all.filter(name => name !== "Web"), [head()]: ["Web"] } });
    assert(steps.Contracts && !steps.Web && !steps["Skill pack"]);
  } finally {
    git("reset", "--quiet", "--hard", first);
  }
});

const quick = (...files) => compared("linux", files, "--quick", "HEAD", "--browser");

test("a quick check has what is nearest and what guards it, and names all that it leaves out", () => {
  const store = quick("crates/store/src/home.rs"), rust = "Rust: the nearest tests and the guards";
  assert.deepEqual(names(store), ["Browser: test:host", "Format", "Repository", "Rust: build the tests", "Rust: lint of libraries and programs", rust, "Web: build the page"]);
  assert.match(store.steps[rust], / --only journeys\/right-repository\.rs --only journeys\/sign-in\.rs (?=--only)/, "before the other guards");
  assert.match(store.steps["Browser: test:host"], / tests\/host\/stranger\.spec\.ts tests\/host\/thread\.spec\.ts /);
  for (const name of ["sign-in", "who-accepts", "a-right-to-open"]) assert(store.steps[rust].includes(` --only journeys/${name}.rs `), name);
  assert.doesNotMatch(store.steps[rust], /killed-host|one-tap/);
  // The build has just these programs, and all of them.
  assert.equal(store.steps["Rust: build the tests"].match(/--test /g).length, store.steps[rust].match(/--only /g).length);
  assert.match(store.leftOut, /^ *Guards that take too long for each branch: build-on-others, /m);
  assert.match(store.leftOut, /^ *Tests of Rust in \d+ programs or crates: .*killed-host.*one-tap/m);
  for (const name of ["Web", "Contracts", "Page tests in"]) assert(store.leftOut.includes(name), name);
  const page = quick("web/src/screens/Home.tsx");
  assert.deepEqual(names(page), ["Browser: test:browser", "Browser: test:browser, 3 times", "Browser: test:browser, the guards", "Browser: test:panel", "Format", "Repository", "Web", "Web: build the page"]);
  assert.match(page.steps["Browser: test:browser"], /test:browser tests\/browser\/home\.spec\.ts --reporter/);
  assert.match(page.steps["Browser: test:browser, the guards"], /tests\/browser\/decisions\.spec\.ts .*--project=desktop --reporter/);
  assert.match(page.leftOut, /^ *On the screen of a phone: accepts, .*decisions/m);
  assert.match(page.leftOut, /^ *Page tests in \d+ files: .*settings/m);
  assert.match(page.leftOut, /^ *Tests against a real Host$/m);
  // Its button has other words now, and tests against a real Host tap it.
  const screen = join(root, "web/src/screens/NewProject.tsx"), before = readFileSync(screen, "utf8"), after = before.replace('children: "Add project"', 'children: "Add it"');
  assert.notEqual(after, before);
  writeFileSync(screen, after);
  const named = quick("web/src/screens/NewProject.tsx");
  assert.match(named.steps["Browser: test:host"], / test:host .*tests\/host\/new-project\.spec\.ts /);
  assert.doesNotMatch(named.steps["Browser: test:host"], /stranger/);
  assert.match(named.leftOut, /^ *Tests against a real Host except those that ran$/m);
  // The same if only the page's own test expects something else.
  const own = join(root, "web/tests/browser/project.spec.ts"), expected = readFileSync(own, "utf8");
  assert(expected.includes('"Add project"'));
  writeFileSync(own, expected.replaceAll('"Add project"', '"Add it"'));
  assert.match(quick("web/tests/browser/project.spec.ts").steps["Browser: test:host"], /tests\/host\/new-project\.spec\.ts /);
  const core = quick("crates/core/src/accept.rs");
  assert.match(core.steps[rust], / --only crates\/core\/src\/lib\.rs accept::\* /);
  assert.match(core.leftOut, /^ *Of orchard-core all but the nearest tests$/m);
  for (const { leftOut } of [core, quick("web/tests/browser/pause.spec.ts")]) {
    for (const name of ["Tests against a real Host", "The tests of a panel's closed frame", "The tests of scripts/rust-tests.mjs"]) assert(leftOut.split("\n").includes(`  ${name}`), name);
  }
  assert.match(compared("darwin", ["scripts/github/checks.mjs"], "--quick", "HEAD").leftOut, /^ *The tests of scripts\/github, which Linux runs$/m);
  assert.doesNotMatch(quick("scripts/github/checks.mjs").leftOut, /scripts\/github/);
  for (const name of ["on-a-mac", "rust-files", "rust-tests"]) assert(quick(`scripts/${name}.mjs`).steps["Script: Rust tests"], name);
  assert.deepEqual(names(quick("docs/handoff.md")), ["Format", "Repository"]);
  assert.match(quick("crates/host/src/door.rs").steps["Browser: test:host"], /test:host tests\/host\/stranger\.spec\.ts tests\/host\/thread\.spec\.ts --reporter/);
  const settings = quick("web/playwright.config.ts");
  assert.deepEqual(names(settings).filter(name => name.startsWith("Rust: ")), [], "nothing in Rust reads them");
  assert.match(settings.steps["Browser: test:host"], /test:host --reporter/);
  assert(settings.steps["Browser: test:browser, the guards"]);
  assert.match(quick("web/tests/host/orchard.ts").steps["Browser: test:host"], /test:host --reporter/, "all of them use it");
});

test("a quick check of a file that nobody knows has every guard, and of the scripts their tests", () => {
  const { steps } = quick("mise.toml"), only = steps["Rust: the nearest tests and the guards"];
  for (const name of ["killed-host", "run-in-a-room", "act-without-asking"]) assert(only.includes(` --only journeys/${name}.rs `), name);
  for (const name of ["Contracts", "Web", "Browser: test:panel", "Browser: test:browser, the guards", "Script: merge"]) assert(steps[name], name);
  assert.match(steps["Rust: lint of libraries and programs"], /--workspace --all-features --lib --bins /);
  assert(!steps["Script: choice"] && quick("scripts/near.mjs").steps["Script: choice"]);
  for (const more of [["--changed"], ["--browser", "--joint"], ["--browser", "--repeated", "x"]]) assert.match(compared("linux", ["README.md"], "--quick", "HEAD", ...more).stderr, /^Usage: /, more.join(" "));
});

test("what takes seconds begins first, and in a quick check the repeats begin last, if all else passed", () => {
  const isBrief = line => /check-repo|cargo fmt|kinds\/|pack-engineering|log\.test|accounts\.py/.test(line);
  const whole = run([]).began.filter(line => !line.startsWith("ended: "));
  assert(whole.findLastIndex(isBrief) < whole.findIndex(line => !isBrief(line)) && whole.filter(isBrief).length >= 7, whole.join("\n"));
  const first = head();
  appendFileSync(join(root, "journeys/answer-once.rs"), "\n#[test]\nfn one_more() {}\n");
  appendFileSync(join(root, "web/tests/browser/ask.spec.ts"), '\ntest("one more", async () => {});\n');
  try {
    for (const more of [{}, LANE]) {
      const { status, said, began } = runWith(more, [], "--quick", first);
      assert.equal(status, 0, said);
      const repeats = began.flatMap((line, at) => / --times 5 | --repeat-each /.test(line) && !line.startsWith("ended: ") ? [at] : []);
      assert.equal(repeats.length, 2);
      // In a divided lane only those of its own side come before one.
      const [pages, others] = [/^taskset -c 0-5 /, /^taskset -c 6-13 /], isRepeat = line => / --times 5 | --repeat-each /.test(line);
      for (const its of more === LANE ? [began.filter(line => pages.test(line)), began.filter(line => others.test(line))] : [began]) assert(its.slice(its.findIndex(isRepeat)).every(isRepeat), began.join("\n"));
      assert.match(said, /^So far: the likeliest tests passed\. New and changed ones run several times now\.$/m);
      assert.match(said, /^What ran: the quick check, /m);
    }
    // The Rust tests end only once a page test repeats, for which the pages' side has the time.
    const beside = runWith(LANE, [["Rust-the-nearest", "--repeat-each"]], "--quick", first);
    assert.equal(beside.status, 0, beside.said);
    const { status, said, began } = runWith({}, [["web/scripts/check.mjs", 1]], "--quick", first);
    assert.equal(status, 1);
    assert(began.some(line => line.includes("rust-tests.mjs --at-once")) && !began.some(line => / --times 5 | --repeat-each /.test(line)), "the rest still ran");
    assert.match(said, /^not run +Rust: new and changed tests, 5 times\nnot run +Browser: test:browser, 10 times$/m);
    assert.match(said, /^So far: Web failed\. The rest still runs\.$/m);
  } finally {
    git("checkout", "--quiet", ".");
  }
});

test("a quick check says that a change needs no test only if nothing that has tests reads its files, and all of its steps passed", () => {
  const first = head(), SAYS = /^No test is needed for this change, and each of its 2 steps passed\.$/m;
  const runIn = (files, since, ends = [], settings = {}, ...more) => {
    for (const file of files) appendFileSync(join(root, file), "\n");
    try {
      return runWith(settings, ends, "--quick", since, ...more);
    } finally {
      git("checkout", "--quiet", ".");
    }
  };
  const of = (files, ends, settings, ...more) => runIn(files, first, ends, settings, ...more);
  // The runner's checks have the lane's settings, and no page is built there for nothing.
  for (const settings of [{}, LANE]) {
    const words = of(["docs/handoff.md", "README.md"], [], settings);
    assert.equal(words.status, 0, words.said);
    assert.match(words.said, SAYS);
    assert.deepEqual(words.began.filter(line => line.includes("web built")), []);
    // Of a check in parts only the plan knows it.
    const tell = `${root}-testless.json`, planned = file => (of([file], [], settings, "--plan", tell), JSON.parse(readFileSync(tell, "utf8")).testless);
    assert.deepEqual([planned("docs/handoff.md"), planned("web/src/screens/Home.tsx")], [2, false]);
    for (const part of ["small", "lint"]) assert.doesNotMatch(of(["docs/handoff.md"], [], settings, "--part", part, "--tell", tell).said, /No test is needed/, part);
    rmSync(tell);
  }
  for (const [name, files, ends] of [
    ["a step failed", ["docs/handoff.md"], [["check-repo", 1]]],
    ["the other step failed", ["docs/handoff.md"], [["cargo fmt", 1]]],
    ["the page reads this one", ["docs/first-tasks/README.md"]],
    ["one more file has tests", ["docs/handoff.md", "web/src/screens/Home.tsx"]],
    ["nobody knows this one", ["docs/handoff.md", "mise.toml"]],
    ["Rust reads this one", ["docs/decisions/005-join.md"]],
    ["and this one", ["docs/orchard.service"]],
    ["the scripts have tests", ["docs/handoff.md", "scripts/measure.py"]],
  ]) for (const more of [{}, LANE]) assert.doesNotMatch(of(files, ends, more).said, /No test is needed/, name);
  assert(of(["docs/first-tasks/README.md"], [], LANE).began.some(line => line.includes("web built")), "a step waits for the page");
  const none = of([]);
  assert.notEqual(none.status, 0, "nothing changed");
  assert.match(none.said, /^Nothing differs from /m);
  assert.doesNotMatch(none.said, /No test is needed/);
  appendFileSync(join(root, "docs/handoff.md"), "\n");
  assert.doesNotMatch(runWith({}, [], "--changed", first).said, /No test is needed/, "only the quick check says it");
  git("checkout", "--quiet", ".");
  // Tests of the Host read this one, also if nobody told the quick check which.
  const quick = join(root, "scripts/quick.mjs"), before = readFileSync(quick, "utf8"), without = before.replace(/^const READERS = .*$/m, "const READERS = {};");
  assert.notEqual(without, before);
  writeFileSync(quick, without);
  git("commit", "--quiet", "--all", "--message", "Without readers");
  try {
    const cut = runIn(["docs/orchard.service"], head());
    assert.deepEqual([cut.status, cut.began.filter(line => line.includes("rust-tests")), /No test is needed/.test(cut.said)], [0, [], false], cut.said);
  } finally {
    git("reset", "--quiet", "--hard", first);
  }
});

test("a quick check leaves out what finds no time, the guards before all else, and names it with its count", () => {
  const at = (file, line, title, project = "desktop") => ({ file: `tests/${file}.spec.ts`, line, title, project }), key = one => `[${one.project}] web/${one.file} › ${one.title}`;
  const first = head(), spec = "web/tests/browser/ask.spec.ts", NEW = readFileSync(join(root, spec), "utf8").split("\n").length + 1;
  const [added, second, near, slow, small, stranger, thread] = [at("browser/ask", NEW, "one more"), at("browser/ask", NEW + 1, "and another"), at("browser/ask", 7, "a tap", "phone"), at("browser/decisions", 1, "a slow guard"), at("browser/pause", 1, "a small guard"), at("host/stranger", 1, "stays outside"), at("host/thread", 1, "answers")];
  const lists = [added, second, near, slow, small, stranger, thread], took = seconds => Object.fromEntries(lists.map((one, at) => [key(one), seconds[at]])), workers = 5;
  // A screen brings the guards of the page, and the store those at a real Host.
  appendFileSync(join(root, spec), '\ntest("one more", async () => {});\n\ntest("and another", async () => {});\n'.replace("\n\ntest(\"and", "\ntest(\"and"));
  appendFileSync(join(root, "web/src/screens/Home.tsx"), "\n");
  appendFileSync(join(root, "crates/store/src/home.rs"), "\n");
  const quick = (seconds, ends = [], more = {}) => runWith({ PROCESSORS: "10", lists, times: { "quick.json": { pages: took(seconds), steps: { "Browser: test:panel": 1 } } }, ...more }, ends, "--quick", first);
  try {
    const all = quick([1, 1, 1, 1, 1, 1, 1]);
    assert.equal(all.status, 0, all.said);
    assert.match(all.said, /^Repeated: 2 of 2 new and changed tests$/m);
    assert.doesNotMatch(all.said, /NO TIME/);
    const kept = JSON.parse(readFileSync(root + "-home/.cache/orchard/quick.json", "utf8"));
    assert.deepEqual([kept.pages[key(added)], kept.steps["Browser: test:browser"] !== undefined], [1, true], "for the next time");

    const unlisted = quick(Array(7).fill(1), [], { lists: lists.filter(one => one !== second) });
    assert.match(unlisted.said, /^Repeated: 1 of 2 .*Not repeated: tests\/browser\/ask\.spec\.ts:\d+$/m, "nobody says that of one that Playwright does not know");

    // The slow guard would need all of the time by itself, and the second new test finds none for its repeats. Each step has halved by then what it knew, because the stand-in takes a second.
    const less = quick([1, 200 * workers, 1, 600 * workers, 1, 1, 1]);
    assert.equal(less.status, 0, less.said);
    assert.match(less.said, /^ *NO TIME for 1 tests, which the whole check of next runs: web\/tests\/browser\/decisions\.spec\.ts 1$/m);
    assert.match(less.said, /^Repeated: 1 of 2 new and changed tests\. .*Not repeated: tests\/browser\/ask\.spec\.ts:\d+$/m);
    const began = part => less.began.find(line => line.includes(part));
    assert.match(began("Browser-test-browser-the-guards"), /test:browser --test-list \S+ --reporter/);
    assert.match(began("Browser-test-browser-10-times"), /--test-list \S+ --repeat-each 10 --reporter/);
    assert.match(began("Rust-the-nearest"), / --until \d+ --always 0 --write /);

    // What the change itself touched runs, however long it takes. Only its repeats find no time then.
    const large = quick([1, 600 * workers, 1, 1, 1, 1, 1]);
    assert.equal(large.status, 0, large.said);
    assert.match(large.said, /^ *NO TIME for [^\n]*ask\.spec\.ts 1[,\n]/m, "only the one that did not change");
    assert.match(large.said, /^Repeated: 1 of 2 new and changed tests\./m);
    // One of Rust that rust-tests.mjs left out is named too.
    const rust = rank => ({ isWhole: true, files: Object.fromEntries(["crates/store/src/lib.rs", "journeys/answer-once.rs"].map(file => [file, { ran: 1, failed: [] }])), late: [{ source: "journeys/ask-to-open.rs", name: "it_opens", rank }] });
    const guard = quick(Array(7).fill(1), [["Rust-the-nearest", 0, rust(3)]]);
    assert.equal(guard.status, 0, guard.said);
    assert.match(guard.said, /^ *NO TIME for 1 tests, which the whole check of next runs: journeys\/ask-to-open\.rs 1$/m);

    // On one side Rust leaves the pages the time they need, and in a divided lane each side has its own.
    const until = (its, from) => (Number(/ --until (\d+)/.exec(its.began.find(line => line.includes("Rust-the-nearest")))[1]) - from) / 1000;
    for (const [more, least, most] of [[{}, 200, 275], [LANE, 500, 575]]) {
      const from = Date.now(), its = quick([1, 1, 1, 1, 1, 1, 300 * (more === LANE ? 4 : workers)], [], more), left = until(its, from);
      assert(left > least && left < most, `${left} s for Rust`);
      assert(its.began.filter(line => / test:(browser|host) /.test(line)).every(line => line.startsWith("ended: ") || line.endsWith(" [built]")), "one step built the page for all");
    }

    // There the plugins' steps wait for Rust, and the pages for those.
    appendFileSync(join(root, "runners/t3-code/trial/answers.py"), "\n");
    const plugins = ["T3 Code plugin: answers", "T3 Code plugin: log", "Omnigent plugin: accounts", "Omnigent plugin: contract"];
    for (const [each, least, most] of [[[30, 1, 200, 1], 300, 370], [[150, 150, 150, 150], 300, 370], [[], 385, 455]]) {
      const from = Date.now(), its = quick([], [], { times: { "quick.json": { pages: took(Array(7).fill(1)), steps: { "Browser: test:panel": 1, ...Object.fromEntries(each.map((seconds, at) => [plugins[at], seconds])) } } } }), left = until(its, from);
      assert(left > least && left < most, `${left} s for Rust before plugins of ${each}`);
      assert(plugins.every(name => name in JSON.parse(readFileSync(root + "-home/.cache/orchard/quick.json", "utf8")).steps), "for the next time");
    }

    // They take the time of the guards, and not that of a changed test of Rust.
    appendFileSync(join(root, "journeys/answer-once.rs"), "\n#[test]\nfn one_more() {}\n");
    const from = Date.now(), long = quick([1, 1, 1, 250 * workers, 250 * workers, 1, 1]), left = until(long, from);
    assert(left > 60, `${left} s for a changed test of Rust`);

    // Playwright can end well without all that was chosen.
    const page = { config: { rootDir: join(root, "web/tests/browser") }, errors: [], suites: [] };
    const fewer = quick(Array(7).fill(1), [["Browser-test-browser-the-guards", 0, page]]);
    assert.equal(fewer.status, 1);
    assert.match(fewer.said, /^ {2}Browser: test:browser, the guards: It ran 0 tests and not the 2 that were chosen$/m);
  } finally {
    git("checkout", "--quiet", ".");
  }
  // Nothing builds the Host before its tests here, so they need more than their own time.
  appendFileSync(join(root, "web/tests/host/thread.spec.ts"), "\n");
  try {
    const kept = () => Object.keys(JSON.parse(readFileSync(root + "-home/.cache/orchard/quick.json", "utf8")).steps);
    const alone = seconds => quick(Array(7).fill(1), [], { times: { "quick.json": { pages: { [key(thread)]: 400 * workers }, steps: { ...(seconds && { "Browser: test:host, with Cargo": seconds }) } } } });
    assert.doesNotMatch(alone(20).said, /NO TIME/);
    assert(!kept().includes("Browser: test:host"));
    for (const seconds of [600, undefined]) assert.match(alone(seconds).said, /^ *NO TIME for 1 tests, .*web\/tests\/host\/thread\.spec\.ts 1$/m, "also where nobody timed it yet");
  } finally {
    git("checkout", "--quiet", ".");
  }
  // A changed test of Rust runs anyway, and is repeated only if there is time.
  appendFileSync(join(root, "journeys/answer-once.rs"), "\n#[test]\nfn one_more() {}\n");
  try {
    const report = { isWhole: true, files: { "journeys/answer-once.rs": { ran: 1, failed: [] } } }, late = [{ source: "journeys/answer-once.rs", name: "one_more", rank: 0 }];
    const again = run([["--times 5", 0, { ...report, late }]], "--quick", first), began = name => again.began.find(line => line.includes(name));
    assert.equal(again.status, 0, again.said);
    assert.match(began("Rust-the-nearest"), / --until \d+ --always 1 /);
    assert.doesNotMatch(began("--times 5"), / --always /);
    assert.match(again.said, /^Repeated: 0 of 1 new and changed tests\. .*Not repeated: journeys\/answer-once\.rs one_more$/m);
    const elsewhere = run([["--times 5", 0, { ...report, late: [], untried: [{ source: "journeys/answer-once.rs", name: "one_more" }, { source: "journeys/answer-once.rs", name: "*" }] }]], "--quick", first);
    assert.match(elsewhere.said, /^Repeated: 0 of 1 new and changed tests\. .*Not repeated: journeys\/answer-once\.rs one_more$/m, "one that Rust ignores did not run");
  } finally {
    git("checkout", "--quiet", ".");
  }
  // Nobody can divide the steps of the panel.
  appendFileSync(join(root, "web/tests/panel/closed-frame.spec.ts"), '\ntest("one more", async () => {});\n');
  try {
    const { status, said } = quick(Array(7).fill(1), [], { times: { "quick.json": { pages: {}, steps: { "Browser: test:panel": 900, "Browser: test:panel, 10 times": 900 } } } });
    assert.equal(status, 0, said);
    assert.match(said, /^pass +\S+ s +Browser: test:panel$/m);
    assert.doesNotMatch(said, /NO TIME for/);
    assert.match(said, /^Repeated: 0 of 1 new and changed tests\. .*Not repeated: tests\/panel\/closed-frame\.spec\.ts:\d+$/m);
  } finally {
    git("checkout", "--quiet", ".");
  }
});

test("a strict change has every guard of its area, without a limit of time but for the repeats, and says so", () => {
  const rust = "Rust: the nearest tests and the guards", quick = (...files) => comparedBy("\nx\n", "linux", files, "--quick", "HEAD", "--browser");
  const data = quick("crates/store/src/schema.sql");
  for (const name of ["seven-steps", "wait-for-others", "killed-host", "go-back"]) assert(data.steps[rust].includes(` --only journeys/${name}.rs `), name);
  assert.match(data.said, /^This change is strict, so all that guards data runs, however long it takes: data because of crates\/store\/src\/schema\.sql\.$/m);
  assert.match(data.leftOut, /^ *Guards that take too long for each branch: build-on-others, let-a-bot-merge, open-as-an-artifact, what-is-told$/m);
  const page = comparedBy("\nfunction Act() {\n}\n", "linux", ["web/src/ui/parts.tsx"], "--quick", "HEAD", "--browser");
  assert.doesNotMatch(quick("web/src/ui/parts.tsx").said, /strict/);
  assert.match(page.steps["Browser: test:browser, the guards"], /tests\/browser\/decisions\.spec\.ts (?!.*--project)/, "on the phone too");
  assert.doesNotMatch(page.leftOut, /screen of a phone/);
  assert.match(page.steps["Browser: test:host"], / tests\/host\/proof\.spec\.ts tests\/host\/stranger\.spec\.ts /);
  assert(page.steps[rust].includes("journeys/what-is-told.rs"));
  const said = compared("linux", ["crates/store/src/home.rs"], "--quick", "HEAD", "--browser", "--strict", "start");
  assert.match(said.said, /all that guards start runs, .*: start because of what somebody said\.$/m);
  for (const name of ["build-on-others", "one-tap", "plugin-runs"]) assert(said.steps[rust].includes(` --only journeys/${name}.rs `), name);
  assert.match(comparedBy("\nvoid 0;\n", "linux", ["scripts/merge.mjs"], "--quick", "HEAD", "--browser").said, /^This change is strict, so of the scripts that decide what merges their own tests run: rights because of scripts\/merge\.mjs\.$/m);
  const both = comparedBy("\nvoid 0;\n", "linux", ["scripts/merge.mjs"], "--quick", "HEAD", "--browser", "--strict", "data");
  assert.match(both.said, /, so all that guards data runs, however long it takes, and of the scripts that decide what merges their own tests run: /);
  assert.match(data.steps[rust], / --only crates\/store\/src\/lib\.rs copy::\* /, "the tests inside of its files");
  assert.match(said.steps[rust], / --only crates\/runner\/src\/lib\.rs way_out::proxy::\* /);
  assert.match(compared("linux", ["README.md"], "--changed", "HEAD", "--strict", "data").stderr, /^Usage: /);

  const first = head(), times = { "quick.json": { pages: {}, steps: {} }, "rust-tests.json": { "answer-once one_more": 9000, "seven-steps x": 9000 } };
  appendFileSync(join(root, "crates/store/src/schema.sql"), "CREATE TABLE x (y);\n");
  appendFileSync(join(root, "journeys/answer-once.rs"), "\n#[test]\nfn one_more() {}\n");
  // Strict for rights too, but no guard of those runs because of it.
  appendFileSync(join(root, "scripts/merge.mjs"), "void 0;\n");
  try {
    const { status, said, began } = runWith({ times }, [], "--quick", first), line = name => began.find(one => one.includes(name));
    assert.equal(status, 0, said);
    assert.doesNotMatch(line("Rust-the-nearest"), / --until /);
    const [, until] = / --until (\d+)/.exec(line("--times 5"));
    assert((until - Date.now()) / 1000 < 575, "the repeats have a limit");
    // Orchard as a service guards the data too, and nobody plays that here.
    assert.match(said, /^Not all that guards data can run here\.$/m);
    assert.doesNotMatch(said, /^All that guards/m);
    const two = runWith({ times }, [], "--quick", first, "--strict", "rights");
    assert.match(two.said, /^All that guards rights ran\.\n\nNot all that guards data can run here\.$/m);
    const failed = runWith({ times }, [["Rust-the-nearest", 1]], "--quick", first);
    assert.equal(failed.status, 1);
    // The scripts have no guards, so nobody says that those ran.
    git("checkout", "--quiet", "crates", "journeys");
    assert.doesNotMatch(runWith({ times }, [], "--quick", first).said, /All that guards/);
  } finally {
    git("checkout", "--quiet", ".");
  }
});

test("only in the lane a short check builds with all processors", () => {
  appendFileSync(join(root, "crates/store/src/home.rs"), "\n");
  try {
    for (const [more, jobs] of [[{}, "3"], [{ ORCHARD_IN_LANE: "1" }, "all"], [LANE, "all"]]) {
      const { began } = runWith(more, [], "--quick", "HEAD");
      assert.equal(/ \[jobs (\w+)\]/.exec(began.find(line => line.includes("cargo test --no-run")))[1], jobs);
    }
  } finally {
    git("checkout", "--quiet", ".");
  }
});

test("the end names what is really wrong, and every test of node that failed", () => {
  const one = (name, how) => `---- one ${name} stdout ----\nthread '${name}' (1) panicked at a.rs:1:1:\n${how}\n`;
  const rust = `${one("fine", "on purpose")}${one("wrong", "left is not right")}\nThe longest: one fine 1.0 s\n\nfailures:\n    one wrong\n\ntest result: FAILED. 1 passed; 1 failed;\n`;
  const node = ["not ok 1 - one", "not ok 2 - two"].map(line => `${line}\n  ---\n  type: 'test'\n  error: 'why'\n  ...\n`).join("");
  for (const more of [[], ["--verbose"]]) {
    const { said } = run([["rust-tests.mjs --at-once", 1, undefined, rust], ["scripts/merge.test.mjs", 1, undefined, node]], ...more);
    assert.match(said, /^Wrong:\n[^]*^ {2}Rust: the tests: thread 'wrong' \(1\) panicked at a\.rs:1:1: {2}left is not right$/m);
    assert.match(said, /^ {2}Script: merge: not ok 1 - one {2}why$/m);
    assert.equal(said.includes("on purpose"), more.length > 0, "all of it only for who asks");
    assert.match(said, /^The verdict: FAILED: 3 tests failed where none can run again\. \d+ steps? failed without the name of a test\nFailed where no test can run again:\n(?: {2}(?:Rust: the tests › one wrong|Script: merge › (?:one|two))\n){3}/m);
  }
});

test("a quick check puts down which tests failed, and what failed or never ran without the name of one", () => {
  const file = "journeys/one-tap.rs", put = `${root}-put.json`, STEP = "Rust: the nearest tests and the guards", rust = (more = {}) => ["rust-tests.mjs --at-once", 1, { isWhole: true, files: { [file]: { ran: 1, failed: ["it_breaks"] } }, share: { all: ["a"], ran: ["a"], late: [], untried: [] }, ...more }, "---- one-tap it_breaks stdout ----\npanicked at a.rs:1:1:\nleft\n"];
  // The second one found no time, so the report does not name it.
  for (const one of [file, "journeys/answer-once.rs"]) appendFileSync(join(root, one), "\n");
  let lists;
  const of = (ends, ...args) => {
    rmSync(put, { force: true });
    const { status, said } = runWith({ ...(args.includes("--part") && { PROCESSORS: "4" }), lists }, ends, "--quick", "HEAD", ...args, put);
    assert.equal(status, 1, said);
    return JSON.parse(readFileSync(put, "utf8"));
  };
  try {
    const names = one => one.map(({ file, name, step }) => [file, name, step]), whole = of([rust()], "--write");
    assert.deepEqual([names(whole.again), whole.unnamed, whole.brought], [[[file, "it_breaks", STEP]], [], []]);
    assert.deepEqual(of([rust({ isWhole: false })], "--write").unnamed, [STEP], "nobody knows what else failed");
    assert.deepEqual(of([rust(), ["check-repo", 1]], "--write").unnamed, ["Repository"]);
    // The same of one part, for the last job at GitHub.
    const its = more => of([rust(more)], "--part", "rust:1/1", "--tell").steps.find(one => one.name === STEP), named = its();
    assert.deepEqual([named.is, named.isNamed, names(named.failures)], ["FAIL", true, [[file, "it_breaks", STEP]]]);
    assert.equal(its({ isWhole: false }).isNamed, false);
    // No repeat begins once something failed, so somebody else has to play what the change brings.
    appendFileSync(join(root, "journeys/answer-once.rs"), "\n#[test]\nfn one_more() {}\n");
    const more = of([rust()], "--write");
    assert.deepEqual([more.unnamed, more.brought], [[], ["journeys/answer-once.rs one_more"]]);
    // Of a file in which all changed the list has the whole place, because it can have tests that nobody can read by themselves.
    writeFileSync(join(root, "web/tests/browser/ask.spec.ts"), 'import { test } from "@playwright/test";\nfor (const how of [1, 2]) test(`new ${how}`, () => {});\n');
    writeFileSync(join(root, "journeys/answer-once.rs"), "#[test]\nfn one_more() {}\n#[test]\n#[ignore]\nfn asleep() {}\nmany!(others);\n");
    const ofRust = ["journeys/answer-once.rs *", "journeys/answer-once.rs asleep", "journeys/answer-once.rs one_more"], every = of([rust()], "--write");
    assert.deepEqual([every.unnamed, every.brought.toSorted()], [[], [...ofRust, "tests/browser/ask.spec.ts"]]);
    assert.deepEqual(of([rust()], "--part", "rust:1/1", "--tell").brought.toSorted(), [...ofRust, "tests/browser/ask.spec.ts"], "the same in each part");
    // Whether they ran somewhere is asked of nobody, so the end of their own step changes nothing.
    assert.deepEqual(of([["check-repo", 1]], "--write").brought, every.brought);
    assert.deepEqual(of([["--times 5", 1]], "--write").brought, every.brought);
    git("checkout", "--quiet", "web/tests/browser/ask.spec.ts", "journeys/answer-once.rs");
    // Playwright says "ok" of a test that never began, because one before it failed.
    appendFileSync(join(root, MAY), "\n");
    const page = (...tests) => of([["test:browser", 1, pageReport([[MAY, "a (tap)", "unexpected"], ...tests])]], "--write");
    assert.deepEqual(names(page().again), [[MAY, "group › a (tap)", "Browser: test:browser"]]);
    assert.deepEqual([page([MAY, "another", "expected"]).unnamed, page([MAY, "another", "skipped"]).unnamed], [[], ["Browser: test:browser"]]);
    // Nor does anybody know how one ended that was chosen and stands in no report.
    lists = ["a (tap)", "another"].map((title, at) => ({ file: MAY.slice("web/".length), title, project: "phone", line: at + 1 }));
    assert.deepEqual([page([MAY, "another", "expected"]).unnamed, page().unnamed], [[], ["Browser: test:browser"]]);
  } finally {
    git("checkout", "--quiet", ".");
    rmSync(put, { force: true });
  }
});

test("a quick check that failed puts down by name what it left out, and in which file of the change that stands", () => {
  const file = "journeys/one-tap.rs", far = "journeys/seven-steps.rs", put = `${root}-put.json`, GUARD = "web/tests/browser/decisions.spec.ts";
  for (const one of [file, MAY, "web/src/screens/Home.tsx"]) appendFileSync(join(root, one), "\n");
  const rust = { isWhole: true, files: { [file]: { ran: 2, wrong: 1, untried: 1, failed: ["it_breaks"] } }, late: [{ source: far, name: "it_waits", rank: 0 }, { source: file, name: "it_comes", rank: 0 }],
    left: [{ file, name: "it_lacks", kind: "untried", why: "x".repeat(300) }, { file: far, name: "it_dozes", kind: "ignored" }, { file: far, name: "gone", kind: "absent" }] };
  const page = pageReport([[MAY, "a (tap)", "expected"], [MAY, "b", "skipped"], [MAY, "b", "skipped"]]);
  for (const { suites } of page.suites.slice(1)) Object.assign(suites[0].specs[0].tests[0], { expectedStatus: "skipped", annotations: [{ type: "skip", description: "Too small" }] });
  const of = (more, ends) => {
    rmSync(put, { force: true });
    const { said } = runWith(more, [...ends, ["Rust-the-nearest", 1, rust, "---- one-tap it_breaks stdout ----\npanicked at a.rs:1:1:\nleft\n"]], "--quick", "HEAD", "--write", put);
    assert(existsSync(put), said);
    return JSON.parse(readFileSync(put, "utf8"));
  };
  try {
    const { left, unnamed } = of({}, [["check-repo", 0, undefined, "ok 3 - small # SKIP It is small\nskipped test_a (A.test_a): NOT TRIED: no tmux\n# skipped 1\n"], ["test:browser", 0, page]]);
    const has = one => assert(left.some(other => JSON.stringify(other) === JSON.stringify(one)), `${JSON.stringify(one)}\n${JSON.stringify(left, null, 1)}`);
    has({ file, name: "it_lacks", kind: "untried", why: `${"x".repeat(200)}…`, touched: file });
    has({ file: far, name: "it_dozes", kind: "ignored" });
    has({ file: far, name: "gone", kind: "absent" });
    has({ file: far, name: "it_waits", kind: "time" });
    has({ file, name: "it_comes", kind: "time", touched: file });
    has({ name: "Repository › small", kind: "skipped", why: "It is small" });
    has({ name: "Repository › test_a (A.test_a)", kind: "untried", why: "NOT TRIED: no tmux" });
    has({ file: MAY, name: "group › b", project: "phone", kind: "skipped", why: "Too small", touched: MAY });
    assert.equal(left.filter(one => one.name === "group › b").length, 1, "each once");
    assert.deepEqual(unnamed, []);
    // What a script in Python or a whole step could not try stands in the file of the change that has it.
    const PANEL = "web/tests/panel/closed-frame.spec.ts", PYTHON = "scripts/runner_cases.py", UNIT = "web/tests/unit/about.test.ts", MODULE = "crates/runner/tests/process/below.rs";
    for (const one of ["kinds/flag-file/check.py", PYTHON, PANEL, UNIT, MODULE]) appendFileSync(join(root, one), "\n");
    const inPython = /^ +def (test_\w+)/m.exec(readFileSync(join(root, PYTHON), "utf8"))[1], sits = { file: "crates/runner/tests/process.rs", name: "below::it_ends", kind: "untried" };
    const its = of({ times: { "quick.json": { pages: {}, steps: { "Browser: test:panel": 1 } } } }, [["check-contracts", 0, undefined, `Not tried: no tmux\nskipped ${inPython} (A.${inPython}): NOT TRIED: no room\n# skipped 1\n`], ["test:panel", 0, pageReport([]), "Not tried: no walls\n"], ["web/scripts/check.mjs", 0, undefined, "skipped it is: NOT TRIED: no zone\n# skipped 1\n"],
      ["Rust-the-nearest", 1, { ...rust, files: { ...rust.files, [sits.file]: { ran: 1, wrong: 1, untried: 0, failed: ["below::it_breaks"] } }, left: [sits] }, "---- one-tap it_breaks stdout ----\npanicked at a.rs:1:1:\nleft\n"]]);
    const touched = name => its.left.find(one => one.name.startsWith(name))?.touched;
    assert.deepEqual([touched(`Contracts › ${inPython}`), touched("Browser: test:panel › A part of it"), touched("Web › it is"), touched("below::it_ends")], [PYTHON, PANEL, UNIT, MODULE], JSON.stringify(its.left, null, 1));
    assert(its.left.some(one => one.name === "Contracts › A part of it" && one.kind === "untried" && one.why === "no tmux"));
    assert.deepEqual(its.again.map(one => [one.name, one.stands]).toSorted(), [["below::it_breaks", MODULE], ["it_breaks", undefined]], "a mark in the file of a module counts too");
    // What never ran has no name of a test, whether time was missing or something before it broke.
    git("checkout", "--quiet", PANEL);
    appendFileSync(join(root, "web/tests/browser/artifacts.spec.ts"), "\n");
    assert.deepEqual(of({ times: { "quick.json": { pages: {}, steps: { "Browser: test:panel": 9000 } } } }, []).unnamed, ["Browser: test:panel"]);
    assert.deepEqual(of({}, [["cargo test --no-run", 1, undefined, "error: x\n"]]).unnamed.filter(name => name.startsWith("Rust: ")).toSorted(), ["Rust: build the tests", "Rust: the nearest tests and the guards"]);
    // More was skipped than has a name, so nobody can say what.
    assert.deepEqual(of({}, [["check-repo", 0, undefined, "ok 3 - small # SKIP It is small\n# skipped 2\n"]]).unnamed, ["Repository"]);
    // A guard of the page that would need all of the time by itself.
    const test = (file, title) => ({ file: file.slice("web/".length), title, project: "desktop", line: 1 }), lists = [test(MAY, "a (tap)"), test(GUARD, "a slow guard")];
    const slow = of({ PROCESSORS: "10", lists, times: { "quick.json": { pages: { [`[desktop] ${GUARD} › a slow guard`]: 30_000 }, steps: {} } } }, []).left.filter(one => one.file === GUARD);
    assert.deepEqual(slow, [{ file: GUARD, name: "a slow guard", project: "desktop", kind: "time" }]);
  } finally {
    git("checkout", "--quiet", ".");
    rmSync(put, { force: true });
  }
});

test("the unit tests of the page name each one that was skipped, with its reason", () => {
  const [, text] = /^const NUMBERS = (`[^]*?`);$/m.exec(readFileSync(join(here, "web/scripts/check.mjs"), "utf8")), reporter = new Function(`return ${text}`)(), file = join(root, "skips.test.mjs");
  writeFileSync(file, 'import { test } from "node:test";\ntest("runs", () => {});\ntest("one", { skip: "Too small" }, () => {});\ntest("group", async t => { await t.test("two", { skip: true }, () => {}); });\n');
  try {
    const { NODE_TEST_CONTEXT: _, ...env } = process.env, { stdout, status } = spawnSync(process.execPath, ["--test", "--test-reporter", "dot", "--test-reporter-destination", "stdout", "--test-reporter", reporter, "--test-reporter-destination", "stdout", file], { encoding: "utf8", env });
    assert.equal(status, 0, stdout);
    assert.deepEqual(skippedIn(stdout).toSorted((a, b) => a.name < b.name ? -1 : 1), [{ name: "one", why: "Too small" }, { name: "two", why: "it gave no reason" }]);
    assert(!hidesSkipped(stdout), stdout);
  } finally {
    rmSync(file);
  }
});

test("the first failure is told while its step still runs, and only the first, also on a Mac", () => {
  for (const [file, part, line, says] of [
    ["web/tests/browser/ask.spec.ts", "test:browser", "  ✘   2 [phone] › tests/browser/ask.spec.ts:7:1 › a tap (1.2s)\n", "Browser: test:browser failed, first with [phone] › tests/browser/ask.spec.ts:7:1 › a tap"],
    ["journeys/one-tap.rs", "rust-tests.mjs --at-once", "Failed just now: one-tap it_breaks\nFailed just now: another\n", "Rust: the nearest tests and the guards failed, first with one-tap it_breaks"],
  ]) {
    appendFileSync(join(root, file), "\n");
    const { said } = run([[part, 1, undefined, line]], "--quick", "HEAD");
    git("checkout", "--quiet", ".");
    assert.deepEqual(said.match(/^So far: .+$/gm), [`So far: ${says}. The rest still runs.`]);
    assert(said.indexOf("So far: ") < said.search(new RegExp(`^FAIL .* ${says.split(" failed")[0]}$`, "m")), said);
  }
});

test("a change repeats its tests, and a joint commit only those that no pull request has like that", () => {
  const spec = "web/tests/browser/ask.spec.ts", journey = "journeys/answer-once.rs";
  const first = head();
  const add = (file, text) => {
    appendFileSync(join(root, file), text);
    git("commit", "--quiet", "--all", "--message", "One more");
  };
  try {
    git("update-ref", "refs/remotes/origin/next", first);
    add(journey, "\n#[test]\nfn one_more() {}\n");
    add(spec, '\ntest("one more", async () => {});\n');
    writeFileSync(join(root, "web/src/screens/HandOver.tsx"), "");
    const alone = list("linux", "--changed", "--browser");
    assert.match(alone.steps["Rust: new and changed tests, 5 times"], /--times 5 --only journeys\/answer-once\.rs one_more --/);
    assert.match(alone.steps["Browser: test:browser, 10 times"], /tests\/browser\/ask\.spec\.ts:\d+ --repeat-each 10/);
    assert.match(alone.steps["Browser: test:browser, 3 times"], /tests\/browser\/hand-over\.spec\.ts --repeat-each 3/);
    assert.match(alone.said, /^New and changed tests run several times:\n {2}5 times journeys\/answer-once\.rs: one_more$/m);
    assert.match(list("linux", "--changed").leftOut, /--repeat-each 10/);
    git("checkout", "--quiet", ".");
    const part = head();
    git("reset", "--quiet", "--hard", first);
    git("merge", "--quiet", "--no-ff", "--message", "Join", part);
    const told = root + "-repeated.json";
    writeFileSync(told, JSON.stringify([part]));
    assert.deepEqual(names(list("linux", "--browser", "--joint", "--repeated", told)).filter(name => name.endsWith(" times")), []);
    // Nobody says that its own check was good.
    const unproven = list("linux", "--browser", "--joint").steps;
    assert.match(unproven["Browser: test:browser, 10 times"], /ask\.spec\.ts:\d+ --repeat-each 10/);
    assert.match(unproven["Rust: new and changed tests, 5 times"], /one_more --/);
    // A pass counts for the tests that ran then, and not for more of the same file.
    const [, line] = /ask\.spec\.ts:(\d+) /.exec(unproven["Browser: test:browser, 10 times"]), before = root + "-before.json";
    for (const [name, isKept] of [[`${spec} ${line}, 10 times`, true], [`${spec}, 10 times`, false], [`${spec} 7, 10 times`, false]]) {
      writeFileSync(before, JSON.stringify({ passed: { [head()]: [name] } }));
      assert.equal(list("linux", "--browser", "--joint", "--after", before).steps["Browser: test:browser, 10 times"] === undefined, isKept, name);
    }
    rmSync(before);
    git("checkout", "--quiet", "-b", "many", first);
    add(spec, Array.from({ length: 41 }, (_, at) => `\ntest("more ${at}", async () => {});\n`).join(""));
    git("checkout", "--quiet", "--detach", first);
    git("merge", "--quiet", "--no-ff", "--message", "Join", "many");
    const many = list("linux", "--browser", "--joint");
    assert.equal(many.steps["Browser: test:browser, 10 times"].match(/ask\.spec\.ts:\d+/g).length, 40);
    assert.match(many.leftOut, /^ *NOT REPEATED, so played once: 1 new or altered tests\. [^\n]*\n *web\/tests\/browser\/ask\.spec\.ts: \d+$/m);
    // A file of which all changed can have tests that nobody can read here.
    git("checkout", "--quiet", "-B", "many", first);
    writeFileSync(join(root, "web/tests/browser/a-loop.spec.ts"), "");
    git("add", "web/tests/browser/a-loop.spec.ts");
    add("web/tests/browser/a-loop.spec.ts", `${Array.from({ length: 41 }, (_, at) => `test("more ${at}", async () => {});\n`).join("")}for (const one of [1]) test(String(one), async () => {});\n`);
    git("checkout", "--quiet", "--detach", first);
    git("merge", "--quiet", "--no-ff", "--message", "Join", "many");
    assert.match(list("linux", "--browser", "--joint").leftOut, /^ *NOT REPEATED, so played once: 1 new [^\n]*\n *web\/tests\/browser\/a-loop\.spec\.ts: 41, and any that this could not read$/m);
    git("branch", "--quiet", "-D", "many");
    git("reset", "--quiet", "--hard", first);
    git("merge", "--quiet", "--no-ff", "--message", "Join", part);
    const joint = head();
    add(journey, "// Again\n#[test]\nfn and_another() {}\n");
    const { steps } = goesOn([], { passed: { [joint]: ["Contracts"] } });
    assert(steps["Rust: the tests"]);
    const again = list("linux", "--browser", "--joint", "--repeated", told);
    rmSync(told);
    assert.match(again.steps["Rust: new and changed tests, 5 times"], /answer-once\.rs and_another --/);
    assert.equal(again.steps["Browser: test:browser, 10 times"], undefined);
  } finally {
    git("reset", "--quiet", "--hard", first);
    git("update-ref", "-d", "refs/remotes/origin/next");
  }
});

test("the parts of a divided check run together exactly what the whole one runs", () => {
  const page = (file, title, line, project) => ({ file: `tests/${file}.spec.ts`, title, line, project });
  const lists = ["decisions", "app", "journey", "artifacts"].flatMap(name => ["desktop", "phone"].flatMap(project => [1, 2, 3].map(line => page(`browser/${name}`, `${name} ${line}`, line, project))))
    .concat([1, 2].map(line => page("host/thread", `thread ${line}`, line, "desktop")), page("host/stranger", "stranger", 1, "desktop"));
  const all = ["a", "b", "c", "d"], tell = root + "-tell.json", more = { PROCESSORS: "4", RUST_TEST_THREADS: "2", lists };
  const rust = at => [["rust-tests.mjs", 0, { isWhole: true, files: {}, share: { all, ran: all.filter((_, one) => one % 2 === at - 1), late: [], untried: [] } }]];
  appendFileSync(join(root, "crates/host/src/show.rs"), "\n");
  appendFileSync(join(root, "web/src/ui/parts.tsx"), "\n");
  try {
    const whole = runWith(more, [["rust-tests.mjs", 0, { isWhole: true, files: {} }]], "--quick", "HEAD");
    const planned = runWith(more, [], "--quick", "HEAD", "--plan", tell), plan = JSON.parse(readFileSync(tell, "utf8"));
    assert.deepEqual([planned.status, planned.began.filter(Boolean)], [0, []], planned.said);
    for (const one of plan.steps) one.seconds = one.kind === "rust" ? 2000 : one.name === "Browser: test:browser, the guards" ? 1000 : 0;
    const parts = Object.values(partsOf(plan)).flat(), began = [];
    assert.deepEqual(parts.filter(one => /rust|pages|host/.test(one)), ["host", "rust:1/2", "rust:2/2", "pages:1/2", "pages:2/2"]);
    const told = parts.map((part) => {
      const its = runWith(more, rust(Number(/:(\d)/.exec(part)?.[1] ?? 1)), "--quick", "HEAD", "--part", part, "--tell", tell);
      assert.equal(its.status, 0, its.said);
      assert.doesNotMatch(its.said, /NO TIME/);
      began.push(...its.began);
      return JSON.parse(readFileSync(tell, "utf8"));
    });
    assert.deepEqual(gaps({ plan, told, commit: head() }), []);
    // What the whole one runs, but for what it needs to run in one piece.
    const plain = lines => new Set(lines.filter(line => !line.startsWith("ended: ") && !/ test:browser| test:host|rust-tests\.mjs/.test(line)).map(line => line.replace(" --message-format=json-render-diagnostics", "").replace(/ \[jobs \w+\]/, "")));
    assert.deepEqual([...plain(whole.began)].filter(line => !plain(began).has(line)), []);
    assert.deepEqual([...plain(began)].filter(line => !plain(whole.began).has(line)), ["cargo build --locked -p orchard-host --bins --examples [built]"]);
    assert(began.filter(line => /^\S*node .*rust-tests\.mjs/.test(line)).every(line => / --built \S+target\/check\/built\.json --part [12]\/2 --write /.test(line)));
    const pages = told.filter(one => one.part.startsWith("pages")).map(one => one.steps.find(step => step.name === "Browser: test:browser, the guards").share);
    assert.equal(pages[0].ran.length + pages[1].ran.length, pages[0].all.length);
    assert.equal(new Set(pages.flatMap(one => one.ran)).size, pages[0].all.length);

    // One that Playwright cannot list could lose tests without anybody seeing it.
    const { lists: _, ...unlisted } = more;
    assert.notEqual(runWith(unlisted, [], "--quick", "HEAD", "--part", "pages:1/2", "--tell", tell).status, 0);
  } finally {
    git("checkout", "--quiet", ".");
    rmSync(tell, { force: true });
  }
});

test("a divided check plays Orchard as a service for what can break it, and any other names it", () => {
  const plan = root + "-service.json", rust = "Rust: Orchard as a service", spoken = /^ *Orchard as a service, which only GitHub's computers play\./m;
  const has = (file, ...more) => {
    appendFileSync(join(root, file), "\n");
    try {
      const its = runWith({}, [], "--quick", "HEAD", ...more, "--plan", plan);
      assert.equal(its.status, 0, its.said);
      return JSON.parse(readFileSync(plan, "utf8")).steps.some(one => one.name === rust);
    } finally {
      git("checkout", "--quiet", ".");
    }
  };
  try {
    for (const file of ["docs/orchard.service", "journeys/as-a-service.rs", "journeys/program/mod.rs", "crates/runner/src/guard.rs", "crates/runner/src/guard/own.rs", "crates/runner/src/below.rs", "crates/runner/src/group.rs", "crates/runner/src/leash/linux.rs", "crates/runner/src/limits.rs", "scripts/github/ready.sh", "crates/host/src/worker.rs"]) assert(has(file), file);
    for (const file of ["docs/handoff.md", "journeys/answer-once.rs", "crates/runner/src/port.rs", "crates/host/src/show.rs", "web/src/screens/Home.tsx"]) assert(!has(file), file);
    assert(has("crates/host/src/show.rs", "--strict", "data"), "it is among all that guards the data");
    appendFileSync(join(root, "crates/runner/src/guard.rs"), "\n");
    const { status, said } = runWith({}, [], "--quick", "HEAD", "--part", "lint", "--tell", plan);
    assert.equal(status, 0, said);
    assert.doesNotMatch(JSON.parse(readFileSync(plan, "utf8")).leftOut.join("\n"), /as-a-service all but|Orchard as a service/, "all of it runs");
    // What Rust ignores counts as left out only where no part plays it.
    const its = ["journeys/as-a-service.rs", "journeys/sign-in.rs"].map(file => ({ file, name: "a_stop", kind: "ignored" })), ends = [["rust-tests.mjs --at-once", 1, { isWhole: true, files: {}, left: its }]];
    const leftIn = (...more) => (runWith({}, ends, "--quick", "HEAD", ...more, plan), JSON.parse(readFileSync(plan, "utf8")));
    assert.deepEqual(leftIn("--part", "rust", "--tell").steps.flatMap(one => one.left ?? []), its.slice(1));
    assert.deepEqual(leftIn("--write").left, its);
  } finally {
    git("checkout", "--quiet", ".");
    rmSync(plan, { force: true });
  }
  const here = quick("crates/runner/src/guard.rs");
  assert.equal(here.steps[rust], undefined);
  assert.match(here.leftOut, spoken);
  assert.doesNotMatch(quick("web/src/screens/Home.tsx").leftOut, spoken);
});

test("the parts of all of trunk run together exactly what one computer runs, and each tries its own failures again", () => {
  const page = (folder, name, line, project) => ({ file: `tests/${folder}/${name}.spec.ts`, title: `${name} ${line}`, line, project }), names = everything().map(name => /browser\/(.*)\.spec/.exec(name)?.[1]).filter(Boolean);
  const lists = [...names.flatMap(name => ["desktop", "phone"].flatMap(project => [1, 2, 3].map(line => page("browser", name, line, project)))), ...[1, 2].map(line => page("host", "thread", line, "desktop"))];
  const programs = everything().filter(name => name.endsWith(".rs")), all = ["a", "b", "c", "d"], tell = root + "-tell.json", more = { PROCESSORS: "4", RUST_TEST_THREADS: "2", lists, ORCHARD_AT_GITHUB: "1" };
  const rust = (at, wrong = []) => ["rust-tests.mjs --at-once", wrong.length > 0 ? 1 : 0, { ...rustReport(programs.map(file => [file, file === HELD ? wrong : []])), share: { all, ran: all.filter((_, one) => one % 2 === at - 1), late: [], untried: [] } }];
  const SERVICE = "journeys/as-a-service.rs", partOf = (part, ...ends) => {
    const its = runWith(more, [...ends, part === "service" ? ["rust-tests.mjs --at-once", 0, rustReport([[SERVICE]])] : rust(Number(/:(\d)/.exec(part)?.[1] ?? 1))], "--part", part, "--tell", tell);
    return { ...its, told: JSON.parse(readFileSync(tell, "utf8")) };
  };
  try {
    const one = runWith(more, [["rust-tests.mjs --at-once", 0, rustReport(programs.map(file => [file]))], ["test:browser", 0, pageReport(everything().filter(name => /browser\/.*\.spec/.test(name)).map(file => [file, "good", "expected"]))]]);
    const planned = runWith(more, [], "--plan", tell), plan = JSON.parse(readFileSync(tell, "utf8"));
    assert.deepEqual([planned.status, planned.began.filter(Boolean), plan.since, plan.guarded], [0, [], head(), []], planned.said);
    for (const one of plan.steps) one.seconds = one.kind === "rust" ? 2000 : one.name === "Browser: test:browser" ? 1000 : 0;
    const parts = Object.values(partsOf(plan)).flat(), began = [];
    assert.deepEqual(parts, ["build", "host", "rust:1/2", "rust:2/2", "service", "pages:1/2", "pages:2/2", "small", "lint", "plugins"]);
    const told = parts.map((part) => {
      const its = partOf(part);
      assert.equal(its.status, 0, its.said);
      assert.deepEqual([its.told.failures, its.told.unnamed, its.told.what], [[], [], "the whole"]);
      began.push(...its.began);
      return its.told;
    });
    assert.deepEqual(gaps({ plan, told, commit: head() }), []);
    const plain = lines => new Set(lines.filter(line => !line.startsWith("ended: ") && !/ test:browser| test:host|rust-tests\.mjs --at/.test(line)).map(line => line.replace(" --message-format=json-render-diagnostics", "").replace(/ \[(jobs \w+|built)\]/g, "")));
    assert.deepEqual([...plain(one.began)].filter(line => !plain(began).has(line)), []);
    assert.deepEqual([...plain(began)].filter(line => !plain(one.began).has(line)).toSorted(), ["cargo build --locked -p orchard-host --bins --examples", "env -u ORCHARD_PAGE_IS_BUILT pnpm --dir web built"]);
    for (const [name, many] of [["Browser: test:browser", 6 * names.length], ["Browser: test:host", 2]]) {
      const ran = told.flatMap(one => one.steps).filter(step => step.name === name).flatMap(step => step.share.ran);
      assert.deepEqual([ran.length, new Set(ran).size], [many, many], name);
    }

    // Only the parts play Orchard as a service, and the whole one names it.
    const { status, stderr } = spawnSync(process.execPath, ["scripts/check.mjs", "--browser", "--part", "service", "--tell", tell], { cwd: root, encoding: "utf8", env: { ...own, HOME: root + "-home" } });
    assert.deepEqual([status, /^Only a computer that GitHub throws away plays Orchard as a service/.test(stderr)], [2, true]);
    assert(!began.some(line => line.includes("[knows where]")), "no test hears that");
    const [service, ...others] = began.filter(line => / --by-hand /.test(line) && !line.startsWith("ended: "));
    assert.deepEqual([others, / --by-hand --only journeys\/as-a-service\.rs -- /.test(service), service.includes(" --part ")], [[], true, false]);
    assert.match(service, / --built \S+\/target\/check\/built\.json --write /);
    assert.doesNotMatch(one.began.join("\n"), /--by-hand/);
    assert.match(one.said, /^ *Orchard as a service, which only GitHub's computers play\./m);
    const stays = partOf("service", [" --limit ", 0, rustReport([[SERVICE, [], 6]])], ["rust-tests.mjs --at-once", 1, rustReport([[SERVICE, ["a_stop"]]])]);
    assert.equal(stays.status, 1, stays.said);
    assert.match(stays.began.find(line => line.includes(" --limit ")), / --by-hand .*--only journeys\/as-a-service\.rs a_stop /, "or no try would find it");
    assert.equal(partOf("service", ["rust-tests.mjs --at-once", 0, rustReport([])]).status, 1, "none of its tests ran");

    // One computer is red if Playwright knows no test of a file, or Cargo built none. So is each part that could have seen it.
    const [gone] = names, without = runWith({ ...more, lists: lists.filter(one => !one.file.endsWith(`/${gone}.spec.ts`)) }, [], "--part", "pages:1/2", "--tell", tell);
    const unbuilt = partOf("rust:1/2", ["rust-tests.mjs --at-once", 0, { ...rustReport(programs.slice(1).map(file => [file])), share: { all, ran: ["a", "c"], late: [], untried: [] } }]);
    for (const its of [without, unbuilt]) {
      assert.equal(its.status, 1, its.said);
      assert.match(its.said, /^FAIL .+(test:browser|the tests)/m);
    }

    // Of a page and of Rust. Both pass each time after that.
    const pages = partOf("pages:1/2", [" --grep ", 0, pageReport(Array(5).fill([MAY, "a", "expected"]))], ["test:browser", 1, pageReport([...names.map(name => [`web/tests/browser/${name}.spec.ts`, "good", "expected"]), [MAY, "a", "unexpected"]])]);
    const ofRust = partOf("rust:1/2", [" --limit ", 0, rustReport([[HELD, [], 6]])], rust(1, ["it_breaks"]));
    for (const [its, name] of [[pages, "group › a"], [ofRust, "it_breaks"]]) {
      assert.equal(its.status, 1, its.said);
      assert.deepEqual([its.told.failures.map(({ name, is, tries, commit }) => [name, is, tries.passed === tries.of, commit]), its.told.unnamed], [[[name, "held", true, head()]], []], its.said);
    }
    assert.match(ofRust.began.find(line => line.includes(" --limit ")), / --times 6 .* --built \S+\/target\/check\/built\.json /, "nobody builds there");
    // The stand-in for Playwright reports only some of the tests, and a real one all of its share.
    const ranOf = part => part.steps.find(step => step.name === "Browser: test:browser").share.ran;
    ranOf(pages.told).push(...ranOf(told.find(one => one.part === pages.told.part)));
    const red = part => told.map(one => one.part === part.told.part ? part.told : one);
    assert.match(result({ plan, told: red(pages), commit: head(), seconds: 1, what: "the whole" }).title, /^Red by chance only: 1 test passed in all tries$/);
  } finally {
    rmSync(tell, { force: true });
  }
});

test("a part belongs to a check with the pages or to the Mac's part, and says what it ran", () => {
  for (const args of [["--part", "small"], ["--browser", "--part", "small"], ["--changed", "HEAD", "--browser", "--part", "small", "--tell", "x"], ["--changed", "HEAD", "--browser", "--plan", "x"], ["--quick", "HEAD", "--part", "small"], ["--quick", "HEAD", "--browser", "--part", "small"], ["--quick", "HEAD", "--browser", "--tell", "x"], ["--quick", "HEAD", "--browser", "--plan", "x", "--part", "small", "--tell", "y"]]) {
    assert.equal(list("linux", ...args).status, 2, args.join(" "));
  }
});
