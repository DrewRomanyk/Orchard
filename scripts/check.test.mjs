// node --test scripts/check.test.mjs
// What check.mjs would run on each system, and what it makes of how its steps end. It really runs nothing here.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after as atEnd, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL("../", import.meta.url));
// These tests run inside a check themselves, whose settings are not theirs.
const { ORCHARD_PAGES_ON: _1, ORCHARD_OTHERS_ON: _2, ORCHARD_PAGE_IS_BUILT: _3, RUST_TEST_THREADS: _4, ...own } = process.env;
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
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "--message", "Before");
  // As if the packages were installed.
  mkdirSync(join(root, "web/node_modules"), { recursive: true });
  writeFileSync(join(root, "web/node_modules/.modules.yaml"), "");
});
atEnd(() => rmSync(root, { recursive: true }));

function list(system, ...args) {
  const as = `data:text/javascript,Object.defineProperty(process, "platform", { value: "${system}" })`;
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", as, "scripts/check.mjs", "--list", ...args], { cwd: root, encoding: "utf8", env: own });
  const [steps, leftOut = ""] = stdout.split("\nLeft out, so this is not the whole suite:\n");
  return { status, stderr, said: stdout, leftOut, steps: Object.fromEntries([...steps.matchAll(/^would run {2}(.+?): (?=\S*(?:node|cargo|uv|env|pnpm) )(.+)$/gm)].map(([, name, command]) => [name, command])) };
}
/** With a file that differs, and as it was again afterwards. */
function changed(system, ...files) {
  for (const file of files) appendFileSync(join(root, file), "\n");
  try {
    return list(system, "--changed", "HEAD");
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
/** `began` has the command of each step in its order. The code of a step can be the part of another one that has to begin before it ends. */
function runWith(more, ends, ...args) {
  const plan = root + "-plan.json", result = root + "-result.json", log = root + "-began";
  writeFileSync(log, "");
  writeFileSync(plan, JSON.stringify(ends));
  const preload = `data:text/javascript,${encodeURIComponent(`
    import cp from "node:child_process";
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const real = cp.spawn, plan = JSON.parse(fs.readFileSync(${JSON.stringify(plan)}, "utf8"));
    Object.defineProperty(process, "platform", { value: "linux" });
    cp.spawn = (command, args, options) => {
      const line = [command, ...args].join(" ");
      const [, code = 0, report] = plan.find(([part]) => line.includes(part)) ?? [];
      fs.appendFileSync(${JSON.stringify(log)}, line + (options.env.ORCHARD_PAGE_IS_BUILT ? " [built]" : "") + "\\n");
      const file = options.env.PLAYWRIGHT_JSON_OUTPUT_FILE ?? args[args.indexOf("--write") + 1];
      if (report) fs.writeFileSync(file, JSON.stringify(report));
      const waits = "for (let n = 0; n < 3000; n++) { if (require('fs').readFileSync(" + JSON.stringify(${JSON.stringify(log)}) + ", 'utf8').includes(" + JSON.stringify(code) + ")) process.exit(0); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } process.exit(1)";
      const child = real(process.execPath, ["-e", typeof code === "string" ? waits : "process.exit(" + code + ")"], options);
      child.on("exit", () => fs.appendFileSync(${JSON.stringify(log)}, "ended: " + line + "\\n"));
      return child;
    };
    syncBuiltinESMExports();`)}`;
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", preload, "scripts/check.mjs", "--browser", "--write", result, ...args], { cwd: root, encoding: "utf8", env: { ...own, ...more } });
  assert(existsSync(result), stdout + stderr);
  const began = readFileSync(log, "utf8").trim().split("\n");
  rmSync(log);
  const { passed, ...written } = JSON.parse(readFileSync(result, "utf8"));
  rmSync(plan);
  rmSync(result);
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

const LANE = { ORCHARD_PAGES_ON: "0-5", ORCHARD_OTHERS_ON: "6-13" };
const isOfPages = line => /test:(browser|panel)|web\/scripts\/check/.test(line);
test("in the lane the page tests run beside the Rust tests, on processors of their own and one after the other", () => {
  // The Rust tests end only once the last of the page tests began.
  const began = runWith(LANE, [["rust-tests.mjs --at-once", "test:panel"]]).began.filter(line => !line.startsWith("ended: "));
  for (const line of began) assert(line.startsWith(`taskset -c ${isOfPages(line) ? "0-5" : "6-13"} `), line);
  assert.match(began.find(line => line.includes("rust-tests.mjs --at-once")), / --at-once 8 /);
  assert.deepEqual(began.filter(isOfPages).map(line => / (web\/scripts|test:\w+)/.exec(line)[1]), ["web/scripts", "test:browser", "test:panel"]);
  // The last one of its side, in a folder of its own, because Playwright empties that.
  const others = began.filter(line => !isOfPages(line));
  assert.match(others.at(-1), / test:host .* --output test-results\/host \[built\]$/);
  for (const line of began.filter(line => line.includes(" test:"))) assert.match(line, / --reporter list,json --workers 4( --output \S+)? \[built\]$/);
  // While one of them reads the page, no other one may build it.
  assert.match(began[0], / env -u ORCHARD_PAGE_IS_BUILT pnpm --dir web built /);
  const { notRun } = runWith(LANE, [["web built", 1]]);
  for (const name of ["journeys/one-tap.rs", "Browser: test:host", "Web"]) assert(notRun.includes(name), name);
});

test("outside of the lane the page tests run alone", () => {
  const { began } = run([]);
  const first = began.findIndex(line => /^pnpm .* test:browser/.test(line));
  assert(first > 0 && began.slice(0, first).filter(line => line.startsWith("ended: ")).length === first / 2, "all that began before them had ended");
  assert(!began.some(line => /taskset|--workers|\[built\]/.test(line)));
});

test("a check that somebody stops ends as a shell says it, and not as one that failed", async () => {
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
    assert.deepEqual(names(list("linux", "--browser", "--joint")).filter(name => name.endsWith(" times")), []);
    const joint = head();
    add(journey, "// Again\n#[test]\nfn and_another() {}\n");
    const { steps } = goesOn([], { passed: { [joint]: ["Contracts"] } });
    assert(steps["Rust: the tests"]);
    const again = list("linux", "--browser", "--joint");
    assert.match(again.steps["Rust: new and changed tests, 5 times"], /one_more .*and_another/);
    assert.equal(again.steps["Browser: test:browser, 10 times"], undefined);
  } finally {
    git("reset", "--quiet", "--hard", first);
    git("update-ref", "-d", "refs/remotes/origin/next");
  }
});
