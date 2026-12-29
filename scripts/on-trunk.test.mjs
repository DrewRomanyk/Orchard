// Guards rights: a failure counts as one of main only if it was shown there
// node --test scripts/on-trunk.test.mjs
// What on-trunk.mjs plays and what it makes of it, with a repository of its own and stand-ins for GitHub, the lock and the tests.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { commandFor, countIn, failedAt, guardsLeft, inTable, isOfTrunk, leftIn, notRepeated, notShown, playedFor, saysGuards, saysPlayed, testAt } from "./on-trunk.mjs";
import { FAILED, hidden, hidesSkipped, nameOf, quoted, saysLeft, skippedIn } from "./what-ran.mjs";

const RUST = { file: "journeys/a.rs", name: "it_breaks" }, PAGE = { file: "web/tests/browser/a.spec.ts", name: "a group › one (tap)", project: "phone" };
const HEAD = "a".repeat(40);

test("a failure is of main only if it failed there at least as often, played as often", () => {
  const of = (trunk, here) => isOfTrunk({ trunk: { of: 10, failed: trunk }, here: here === undefined ? undefined : { of: 10, failed: here } });
  assert.deepEqual([of(3, 3), of(10, 2), of(1, 0)], [true, true, true]);
  assert.deepEqual([of(0, 0), of(0, 1), of(1, 2), of(9, 10), of(3, undefined)], [false, false, false, false, false]);
  assert(!isOfTrunk(undefined));
  assert(!isOfTrunk({ trunk: { of: 0, failed: 0 }, here: { of: 0, failed: 0 } }), "it is not there");
  assert(!isOfTrunk({ trunk: { of: 10, failed: 5 }, here: { of: 1, failed: 1 } }), "not as often");
  assert(!isOfTrunk({ trunk: { of: 5, failed: 5 }, here: { of: 5, failed: 1 } }), "ten times each");
  const trunk = { of: 10, failed: 2 }, played = { tests: [{ ...RUST, trunk, here: trunk }, { ...PAGE, trunk, here: trunk }] };
  assert.deepEqual(notShown([RUST, PAGE], played), []);
  const others = [{ ...RUST, name: "another" }, { ...PAGE, project: "desktop" }];
  assert.deepEqual(notShown([RUST, ...others], played), others);
  assert.deepEqual(notShown([RUST], undefined), [RUST]);
});

test("a test that the change brings has to pass each of ten times, at exactly its place", () => {
  const played = { repeated: [["a", 10, 0], ["b", 30, 0], ["c", 10, 1], ["d", 9, 0], ["e", 0, 0]].map(([place, of, failed]) => ({ place, here: { of, failed } })) };
  assert.deepEqual(notRepeated(["a", "b", "c", "d", "e", "f"], played), ["c", "d", "e", "f"]);
  // Of what this computer cannot try the comment says why. What it does not even have, skips or ignores was shown by nobody.
  const left = (kind, of = 0, failed = 0) => notRepeated(["a"], { repeated: [{ place: "a", here: { of, failed, left: [{ file: "a.rs", name: "a", kind }] } }] }).length;
  assert.deepEqual([left("untried"), left("untried", 20), left("untried", 0, 1), left("absent"), left("skipped"), left("ignored"), left("ignored", 10)], [0, 0, 1, 1, 1, 1, 0]);
  assert.deepEqual([notRepeated(["a"], undefined), notRepeated(["a"], { tests: [] }), notRepeated([], undefined)], [["a"], ["a"], []]);
  assert.deepEqual(testAt("tests/browser/a.spec.ts:12"), { file: "web/tests/browser/a.spec.ts", line: 12 });
  assert.deepEqual(testAt("tests/host/a.spec.ts"), { file: "web/tests/host/a.spec.ts", line: undefined });
  assert.deepEqual(testAt("crates/core/src/lib.rs x::y"), { file: "crates/core/src/lib.rs", name: "x::y" });
  assert.deepEqual(["journeys/a.rs *", "crates/core/src/lib.rs x::y::*"].map(testAt), [{ file: "journeys/a.rs", name: "*" }, { file: "crates/core/src/lib.rs", name: "x::y::*" }]);
  for (const place of ["journeys/a.rs", "journeys/a.rs a*", "tests/panel/a.spec.ts:1", "tests/browser/../a.spec.ts", "scripts/a.test.mjs:3", "x tests/browser/a.spec.ts:1", "", "--config=x.spec.ts"]) assert.equal(testAt(place), undefined, place);
});

test("what failed is read from exactly the check that the status names, and what was played only for exactly this commit", () => {
  const at = (...runs) => failedAt(() => JSON.stringify({ check_runs: runs }), HEAD, { target_url: "x/7" }), put = (tests, page = "x/7") => ({ page, tests, unnamed: [], brought: [], left: [] }), app = { slug: "github-actions" }, text = what => ({ text: `What it reads:\n\n${hidden(what, "failed")}` });
  assert.deepEqual(at({ id: 1, app, output: text(put([RUST])) }, { id: 3, app, output: text(put([PAGE])) }, { id: 2, app, output: text(put([])) }), put([PAGE]));
  assert.deepEqual(at({ id: 1, app, output: text(put([RUST])) }, { id: 2, app, output: text(put([PAGE], "x/8")) }), put([RUST]), "the newer one is of another check");
  assert.equal(at({ id: 1, app, output: text(put([RUST], "x/8")) }), undefined);
  assert.equal(failedAt(() => JSON.stringify({ check_runs: [{ id: 1, app, output: text(put([RUST], undefined)) }, { id: 2, app, output: text({ tests: [], unnamed: [], brought: [], left: [] }) }] }), HEAD, {}), undefined, "neither names a check");
  assert.equal(at({ id: 1, app, output: text({ page: "x/7", tests: [], unnamed: [], left: [] }) }), undefined, "it does not say what was not repeated");
  assert.equal(at({ id: 1, app, output: text({ page: "x/7", tests: [], unnamed: [], brought: [] }) }), undefined, "nor this what was left out");
  assert.equal(at(), undefined);
  assert.equal(at({ id: 1, app, output: { text: null } }), undefined);
  assert.equal(at({ id: 1, app, output: { text: "no result" } }), undefined);
  assert.equal(at({ id: 1, app: { slug: "another" }, output: text(put([RUST])) }), undefined, "only GitHub's own job says it");
  let asked;
  failedAt((...args) => (asked = args.join(" "), '{"check_runs":[]}'), HEAD, {});
  assert.equal(asked, `api repos/{owner}/{repo}/commits/${HEAD}/check-runs?check_name=${encodeURIComponent(FAILED)}&per_page=100`);
  const said = (head, trunk) => ({ body: `Why\n\n${hidden({ head, trunk: trunk.repeat(40), tests: [] }, "on-trunk")}` });
  assert.equal(playedFor([said(HEAD, "1"), said(HEAD, "2"), said("b".repeat(40), "3"), { body: "Fine" }], HEAD).trunk, "2".repeat(40));
  assert.equal(playedFor([said(HEAD, "1"), said(HEAD, "x")], HEAD).trunk, "1".repeat(40), "that is no commit");
  assert.equal(playedFor([said("b".repeat(40), "3")], HEAD), undefined);
  assert.equal(playedFor([{ body: `${said(HEAD, "1").body}\nand more` }], HEAD), undefined, "only the last thing there");
});

test("each test is played by exactly its name", () => {
  const of = one => commandFor(one, "report.json", () => "orchard-core").join(" ");
  assert.equal(of(RUST), "node scripts/rust-tests.mjs --at-once 5 --times 10 --limit 600 --write report.json --only journeys/a.rs it_breaks -- --workspace --test a --all-features");
  assert.match(of({ file: "crates/core/src/lib.rs", name: "x::y" }), / --only crates\/core\/src\/lib\.rs x::y -- -p orchard-core --lib /);
  assert.match(of({ file: "crates/host/src/main.rs", name: "x::y" }), / -- -p orchard-core --bins /);
  assert.match(of(PAGE), /^pnpm --dir web test:browser tests\/browser\/a\.spec\.ts --project=phone --grep  a group one \\\(tap\\\)\( @\\S\+\)\*\$ --repeat-each 10 --workers 5 /);
  assert.match(of({ ...PAGE, file: "web/tests/host/a.spec.ts" }), /^pnpm --dir web test:host /);
  assert.match(of(testAt("tests/browser/a.spec.ts:12")), /^pnpm --dir web test:browser tests\/browser\/a\.spec\.ts:12 --repeat-each 10 --workers 5 /);
  assert.match(of(testAt("tests/browser/a.spec.ts")), / tests\/browser\/a\.spec\.ts --repeat-each 10 /);
  assert.equal(commandFor({ file: "scripts/a.test.mjs", name: "x" }, "report.json"), undefined);
});

test("a test that was not tried gives no number, but its name and why", () => {
  const file = RUST.file, why = "no systemd", untried = { file, name: "x", kind: "untried", why }, of = (ran, its, left = []) => countIn({ isWhole: true, files: { [file]: { ran, wrong: 0, ...its } }, left }, RUST, "/x");
  assert.deepEqual(of(10, { untried: 10 }, [untried, { ...untried, file: "journeys/b.rs" }]), { of: 0, failed: 0, left: [untried] });
  assert.deepEqual(of(30, { untried: 10 }, [untried]).of, 20);
  assert.deepEqual(of(10, { untried: 0 }), { of: 10, failed: 0 });
  assert.equal(saysPlayed({ of: 0, failed: 0, left: [untried] }), "`journeys/a.rs › x`: not tried on this computer, because it says: `no systemd`");
  assert.equal(saysPlayed({ of: 20, failed: 1, left: [untried] }), "failed 1 of 20 times; `journeys/a.rs › x`: not tried on this computer, because it says: `no systemd`");
  assert.deepEqual([{ of: 10, failed: 0 }, { of: 0, failed: 3 }, { of: 0, failed: 0 }].map(saysPlayed), ["failed 0 of 10 times", "failed 3 times", "did not run"]);
  assert.deepEqual([{ of: 10, failed: 0 }, { of: 0, failed: 3 }, { of: 0, failed: 0 }, { of: 0, failed: 0, left: [untried] }].map(one => inTable(one, "not there")), ["0 of 10", "failed 3 times", "not there", "not tried on this computer: `no systemd`"]);
  // What a test says stays text in one line, and calls nobody.
  assert.equal(saysLeft({ file, name: "a `b`", project: "phone", kind: "untried", why: "x\n\nStrict: no <!-- @somebody | --> `y`" }), "`journeys/a.rs › a b` (`phone`): not tried on this computer, because it says: `x Strict: no !-- somebody -- y`");
  assert.deepEqual(["time", "absent", "ignored", "skipped"].map(kind => saysLeft({ name: "x", kind })), ["`x`: there was no time for it", "`x`: not tried, because this computer has no such test", "`x`: Rust ignores it", "`x`: skipped"]);
  const said = "ok 1 - a # SKIP\n    ok 2 - b # SKIP Too few processors\nskipped test_c (A.test_c): NOT TRIED: no tmux\n# skipped 2\n";
  assert.deepEqual(skippedIn(said), [{ name: "a", why: "it gave no reason" }, { name: "b", why: "Too few processors" }, { name: "test_c (A.test_c)", why: "NOT TRIED: no tmux" }]);
  assert.deepEqual([hidesSkipped(said), hidesSkipped("ok 1 - a # SKIP\n# skipped 2\n"), hidesSkipped("OK (skipped=1)\n"), hidesSkipped("# skipped 0\n")], [false, true, true, false]);
});

test("no name of a test steers a terminal, leaves its line or becomes more than text in a comment", () => {
  const name = "a\u001b[2J\u202eb\u009b1m\u2028\n\n| ![x](https://x/y) @somebody `c` <!-- on-trunk", said = nameOf({ file: "journeys/a.rs", name, project: "\u001b[1m" });
  assert.equal(said, "`journeys/a.rs › a\\u{1b}[2J\\u{202e}b\\u{9b}1m ![x](https://x/y) somebody c !-- on-trunk` (`\\u{1b}[1m`)");
  const all = [said, saysLeft({ file: name, name, kind: "untried", why: name }), saysGuards({ name, kind: "time", touched: name, guards: { words: ["room"] } }), inTable({ of: 0, failed: 0, left: [{ kind: "skipped", why: name }] }, "")].join(" ");
  assert.doesNotMatch(all, /[\p{C}\p{Zl}\p{Zp}|<>@]/u);
  assert.equal(all.replaceAll(/`[^`]*`/g, "").includes("!["), false, "and a picture only as code");
  assert.equal(quoted("x".repeat(400)), `\`${"x".repeat(300)}…\``);
});

test("a safety test that the change touches and nobody tried is found by its file, whichever side has the mark", () => {
  const GUARD = "// Guards room: x\n", NONE = "// Guards nothing\n", ONE = `${NONE}use a;\n// Guards tap: y\n#[test]\nfn b() {}\n`, one = { file: "journeys/a.rs", name: "b", kind: "untried", touched: "journeys/a.rs" };
  const found = (more, ...texts) => guardsLeft([{ ...one, ...more }], () => texts).length;
  assert.deepEqual([found({}, GUARD), found({}, NONE, GUARD), found({}, GUARD, ""), found({}, NONE), found({}, ONE), found({ name: "c" }, ONE), found({ name: "*" }, ONE), found({ name: "x::*" }, ONE)], [1, 1, 1, 0, 1, 0, 1, 1]);
  assert.deepEqual(["time", "absent", "ignored", "skipped"].map(kind => found({ kind }, GUARD)), [1, 1, 0, 0]);
  assert.equal(found({ touched: undefined }, GUARD), 0, "the change does not touch it");
  // In a module its own file can say more than the first one, and a step can name no file at all.
  const read = file => [file === "journeys/a/way.rs" || file === "scripts/a.py" ? GUARD.replace("//", file.endsWith("py") ? "#" : "//") : NONE];
  assert.deepEqual([guardsLeft([{ ...one, touched: "journeys/a/way.rs" }], read).length, guardsLeft([{ name: "Contracts › test_a", kind: "untried", touched: "scripts/a.py" }], read).length], [1, 1]);
  assert.equal(guardsLeft([{ ...one, touched: "journeys/a/way.rs" }], file => [file === one.file ? GUARD : NONE]).length, 1, "and the first one more than the module");
  assert.match(saysGuards(guardsLeft([one], () => [GUARD])[0]), /^`journeys\/a\.rs › b`: not tried on this computer\. It is a safety test for room in `journeys\/a\.rs`, which this change touches$/);
  assert.deepEqual(leftIn(["a"], { repeated: [{ place: "a", here: { left: [one] } }, { place: "b", here: { left: [one] } }, { place: "a", here: {} }] }), [one]);
  assert.deepEqual(leftIn(["a"], undefined), []);
});

test("only a report that has its end says how often a test failed", () => {
  assert.deepEqual(countIn({ isWhole: true, files: { [RUST.file]: { ran: 10, wrong: 3 } } }, RUST, "/x"), { of: 10, failed: 3 });
  assert.deepEqual(countIn({ isWhole: true, files: {} }, RUST, "/x"), { of: 0, failed: 0 });
  assert.equal(countIn({ isWhole: false, files: { [RUST.file]: { ran: 10, wrong: 3 } } }, RUST, "/x"), undefined);
  const spec = (title, ...tests) => ({ title, line: title.length, file: "a.spec.ts", tests: tests.map(([projectName, status]) => ({ projectName, status })) });
  const said = { errors: [], config: { rootDir: "/x/web/tests/browser" }, suites: [{ title: "a.spec.ts", specs: [spec("other", ["phone", "unexpected"])], suites: [{ title: "a group", specs: [spec("one (tap)", ["phone", "expected"], ["phone", "unexpected"], ["phone", "flaky"], ["phone", "skipped"], ["desktop", "unexpected"])] }] }] };
  assert.deepEqual(countIn(said, PAGE, "/x"), { of: 3, failed: 2 });
  // By its place it counts on all devices, and a whole file with everything in it.
  assert.deepEqual([9, 5, 6].map(line => countIn(said, { file: PAGE.file, line }, "/x")), [{ of: 4, failed: 3 }, { of: 1, failed: 1 }, { of: 0, failed: 0 }]);
  assert.deepEqual([countIn(said, { file: PAGE.file }, "/x"), countIn(said, { file: "web/tests/browser/b.spec.ts" }, "/x")], [{ of: 1, failed: 4 }, { of: 0, failed: 0 }]);
  // One that is skipped on each device is not hidden by the others.
  const asleep = structuredClone(said);
  asleep.suites[0].specs.push(spec("sleeps", ["phone", "skipped"], ["desktop", "skipped"]));
  const sleeps = { file: PAGE.file, name: "sleeps", kind: "skipped", why: "Too small" };
  for (const one of asleep.suites[0].specs.at(-1).tests) one.annotations = [{ type: "issue" }, { type: "skip", description: "Too small" }];
  assert.deepEqual([countIn(asleep, { file: PAGE.file }, "/x"), countIn(asleep, { file: PAGE.file, line: 5 }, "/x"), countIn(asleep, PAGE, "/x")], [{ of: 0, failed: 4, left: [sleeps] }, { of: 1, failed: 1 }, { of: 3, failed: 2 }]);
  // Nor by one of the same title in another group, or at another line, nor by one of the same loop. One that is meant for one device runs there.
  const [twin, line, loop, phone] = [["another group", "other", 5], ["a group", "one (tap)", 40], ["a group", "one (key)", 9], ["a group", "small", 5]].map(([group, title, line], at) => {
    const its = structuredClone(said);
    its.suites[0].suites.push({ title: group, specs: [{ ...spec(title, ["phone", at === 3 ? "expected" : "skipped"], ["desktop", "skipped"]), line }] });
    return countIn(its, { file: PAGE.file }, "/x");
  });
  assert.deepEqual([twin, line, loop, phone].map(one => one.of), [0, 0, 0, 1]);
  // Where no browser begins, each test fails on every commit.
  for (const message of ["Error: browserType.launch: Executable doesn't exist at /x", "Error: browserType.launchPersistentContext: Target closed"]) {
    const none = structuredClone(said);
    none.suites[0].suites[0].specs[0].tests[1].results = [{ errors: [{ message }] }];
    assert.equal(countIn(none, PAGE, "/x"), undefined, message);
  }
  const other = structuredClone(said);
  other.suites[0].suites[0].specs[0].tests[1].results = [{ errors: [{ message: "Error: it broke" }, {}] }];
  assert.deepEqual(countIn(other, PAGE, "/x"), { of: 3, failed: 2 });
  assert.equal(countIn({ ...said, errors: ["x"] }, PAGE, "/x"), undefined);
});

/** A repository whose trunk has some commits. `fails` says which tests fail how often in a commit, by what stands in the file `state`. */
function inside(use) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "on-trunk-"))), repo = join(root, "repo"), home = join(root, "home"), hub = join(root, "hub.json");
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim();
  const write = (path, text, mode) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    if (mode) chmodSync(path, mode);
  };
  const commit = (state, subject = `State ${state}`, body = "") => {
    write(join(repo, "state"), JSON.stringify(state));
    git("add", ".");
    git("commit", "--quiet", "--allow-empty", "-m", subject, ...(body ? ["-m", body] : []));
    return git("rev-parse", "HEAD");
  };
  const change = (how) => {
    const now = JSON.parse(readFileSync(hub, "utf8"));
    how(now);
    write(hub, JSON.stringify(now));
  };
  try {
    execFileSync("git", ["init", "--quiet", "--bare", join(root, "origin")]);
    mkdirSync(repo);
    git("init", "--quiet", "-b", "trunk");
    git("config", "user.name", "Somebody");
    git("config", "user.email", "somebody@example.test");
    git("remote", "add", "origin", join(root, "origin"));
    cpSync(dirname(fileURLToPath(import.meta.url)), join(repo, "scripts"), { recursive: true, filter: from => statSync(from).isDirectory() || /\.(mjs|json)$/.test(from) && !from.endsWith(".test.mjs") });
    // So that these tests hold whatever the real one is called.
    write(join(repo, "scripts/trunk.mjs"), readFileSync(join(repo, "scripts/trunk.mjs"), "utf8").replace(/TRUNK = "\w+"/, 'TRUNK = "trunk"'));
    write(join(repo, RUST.file), "");
    write(join(repo, ".gitignore"), "target\n");
    write(hub, JSON.stringify({ head: "", statuses: {}, runs: [], said: [], from: 1, may: "write" }));
    write(join(root, "bin/gh"), `#!${process.execPath}\nconst fs = require("node:fs"), now = JSON.parse(fs.readFileSync(${JSON.stringify(hub)})), args = process.argv.slice(2), sha = /\\w{40}/.exec(args[1])?.[0];
      if (args[0] === "pr") { now.said.push(args[args.indexOf("--body") + 1]); fs.writeFileSync(${JSON.stringify(hub)}, JSON.stringify(now)); }
      else if (args[1].includes("check-runs")) console.log(JSON.stringify({ check_runs: now.runs }));
      else if (args[1].endsWith("/pulls/7")) console.log(JSON.stringify({ state: "open", user: { login: "somebody" }, head: { sha: now.head, repo: { id: now.from } }, base: { repo: { id: 1 } } }));
      else if (args[1].endsWith("/collaborators/somebody/permission")) console.log(JSON.stringify({ permission: now.may }));
      else console.log(JSON.stringify(now.statuses[sha] ?? []));\n`, 0o755);
    write(join(root, "bin/flock"), `#!/bin/sh\necho "$2" > "${root}/lock"\nshift 2\nexec "$@"\n`, 0o755);
    write(join(root, "bin/lockf"), `#!/bin/sh\necho "$2" > "${root}/lock"\nshift 2\nexec "$@"\n`, 0o755);
    // It stands in for the tests: each name fails as often as the commit says, and one that it does not know never ran.
    write(join(root, "bin/mise"), `#!${process.execPath}\nconst fs = require("node:fs"), args = process.argv.slice(2);
      fs.appendFileSync(${JSON.stringify(join(root, "env"))}, JSON.stringify(process.env) + "\\n");
      if (args.includes("install")) process.exit(fs.existsSync(${JSON.stringify(join(root, "no-"))} + (args.includes("playwright") ? "browser" : "packages")) ? 1 : 0);
      const [file, name] = args[args.indexOf("--only") + 1].split(" "), state = JSON.parse(fs.readFileSync("state")), commit = require("node:child_process").execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
      fs.appendFileSync(${JSON.stringify(join(root, "played"))}, commit + " " + name + "\\n");
      if (state === "broken") process.exit(1);
      fs.writeFileSync(args[args.indexOf("--write") + 1], JSON.stringify({ isWhole: true, files: name in state ? { [file]: typeof state[name] === "string" ? { ran: 10, wrong: 0, untried: 10 } : { ran: 10, wrong: state[name], untried: 0 } } : {},
        ...(!state.isOld && { left: typeof state[name] === "string" ? [{ file, name, kind: "untried", why: state[name] }] : [] }) }));\n`, 0o755);
    const run = (...args) => {
      const { GITHUB_TOKEN: _, ...env } = process.env;
      const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/on-trunk.mjs", ...args], { cwd: repo, encoding: "utf8", env: { ...env, HOME: home, GH_TOKEN: "secret", SSH_AUTH_SOCK: "secret", SOMETHING_NEW: "secret", CARGO_TARGET_DIR: "secret", ORCHARD_HAS_HEAVY_LOCK: "", PATH: [join(root, "bin"), process.env.PATH].join(delimiter) } });
      return { status, out: stdout, error: stderr };
    };
    use({ git, commit, change, run, hub: () => JSON.parse(readFileSync(hub, "utf8")), read: name => existsSync(join(root, name)) ? readFileSync(join(root, name), "utf8") : "", home, write });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const push = git => git("push", "--quiet", "--force", "origin", "trunk:trunk", "HEAD:refs/heads/part");
const failed = (names, { unnamed = [], brought = [], left = [] } = {}) => [{ id: 1, app: { slug: "github-actions" }, output: { text: `x\n\n${hidden({ page: "x/7", tests: names.map(name => ({ file: RUST.file, name })), unnamed, brought, left }, "failed")}` } }];
const RED = { context: "Linux", state: "failure", description: "Failed: Rust", target_url: "x/7" };

test("it plays what failed on the newest commit of main and on the change, and writes both down", () => inside(({ git, commit, change, run, hub, read, home, write }) => {
  commit({ old: 9 });
  const trunk = commit({ old: 4, mine: 0, worse: 1 });
  git("checkout", "--quiet", "-b", "part");
  const head = commit({ old: 4, mine: 10, worse: 2, added: 10 });
  push(git);
  change(now => Object.assign(now, { head, statuses: { [head]: [RED] }, runs: failed(["old", "mine", "worse", "added"]) }));
  const { status, out, error } = run("7");
  assert.equal(status, 1);
  assert.match(error, /Not every failure was in trunk before\./);
  assert.match(hub().said[0], /^Answer: /, "otherwise merge.mjs takes it for a possible no");
  const [said] = hub().said, played = playedFor([{ body: said }], head);
  assert.equal(played.trunk, trunk);
  assert.deepEqual(played.tests.map(one => [one.name, one.trunk, one.here]), [["old", { of: 10, failed: 4 }, { of: 10, failed: 4 }], ["mine", { of: 10, failed: 0 }, undefined], ["worse", { of: 10, failed: 1 }, { of: 10, failed: 2 }], ["added", { of: 0, failed: 0 }, undefined]]);
  for (const line of [/^\| `journeys\/a\.rs › old` \| 4 of 10 \| 4 of 10 \| trunk \|$/m, /› mine` \| 0 of 10 \| not played \| this change \|$/m, /› worse` \| 1 of 10 \| 2 of 10 \| this change \|$/m, /› added` \| not there \| not played \| this change \|$/m]) assert.match(said, line);
  assert.deepEqual(read("played").trim().split("\n"), [...["old", "mine", "worse", "added"].map(name => `${trunk} ${name}`), ...["old", "worse"].map(name => `${head} ${name}`)]);
  assert.equal(read("lock").trim(), join(home, ".cache/orchard/heavy.lock"));
  assert.match(out, /This waits for the lock/);
  change(now => now.runs = failed(["old"]));
  assert.equal(run("7").status, 0, "all of it was there before");
  // Whatever is no name of a test is of the change, and a build that breaks shows nothing.
  change(now => Object.assign(now, { runs: failed(["old"], { unnamed: ["Web"] }), said: [] }));
  assert.match(run("7").error, /^In `Web` more is wrong than the names of tests say/);
  change(now => now.runs = []);
  assert.match(run("7").error, /^The last quick check of \w{7} left no names/);
  change(now => now.runs = failed([]));
  assert.match(run("7").error, /^No test failed/);
  change(now => now.runs = failed(["old"]));
  write(join(home, ".cache/orchard/on-trunk/new"), "mine\n");
  assert.match(run("7").error, /^Somebody changed files in /);
  rmSync(join(home, ".cache/orchard/on-trunk/new"));
  git("checkout", "--quiet", "trunk");
  commit("broken");
  push(git);
  assert.match(run("7").error, /^Nobody knows how `journeys\/a\.rs › old` ended/);
  assert.deepEqual(hub().said, []);
}));

test("it plays what the change brings and the check did not repeat, on the change alone", () => inside(({ git, commit, change, run, hub, read }) => {
  const trunk = commit({ old: 4 });
  git("checkout", "--quiet", "-b", "part");
  const head = commit({ old: 4, fresh: 0, shaky: 1 }), at = name => `${RUST.file} ${name}`;
  push(git);
  change(now => Object.assign(now, { head, statuses: { [head]: [RED] }, runs: failed(["old"], { brought: [at("fresh")] }) }));
  assert.equal(run("7").status, 0);
  assert.deepEqual(read("played").trim().split("\n"), [`${trunk} old`, `${head} old`, `${head} fresh`]);
  const said = () => hub().said.at(-1);
  assert.deepEqual(playedFor([{ body: said() }], head).repeated, [{ place: at("fresh"), here: { of: 10, failed: 0 } }]);
  assert.match(said(), /^- `journeys\/a\.rs fresh`: failed 0 of 10 times$/m);
  change(now => now.runs = failed(["old"], { brought: [at("fresh"), at("shaky"), at("gone")] }));
  const { status, error } = run("7");
  assert.deepEqual([status, /Not every test that this change brings passed each time\./.test(error)], [1, true], error);
  assert.match(said(), /shaky`: failed 1 of 10 times, and has to pass 10 of 10\n- `journeys\/a\.rs gone`: did not run, and has to pass/);
  // Also if nothing failed on main, the new ones play on the change.
  change(now => now.runs = failed(["fresh"], { brought: [at("shaky")] }));
  assert.equal(run("7").status, 1);
  assert.deepEqual(read("played").trim().split("\n").slice(-2), [`${trunk} fresh`, `${head} shaky`]);
  const before = hub().said.length;
  change(now => now.runs = failed(["old"], { brought: ["tests/panel/a.spec.ts:3"] }));
  assert.match(run("7").error, /^Nobody can play `tests\/panel\/a\.spec\.ts:3` by itself/);
  assert.equal(hub().said.length, before);
}));

test("the comment names what nobody tried, and never says of it how often it failed", () => inside(({ git, commit, change, run, hub, read, write }) => {
  const at = name => `${RUST.file} ${name}`, repo = git("rev-parse", "--show-toplevel"), guards = text => write(join(repo, RUST.file), `// Guards ${text}\n`);
  guards("nothing");
  const trunk = commit({ old: 4, asleep: "no systemd" });
  git("checkout", "--quiet", "-b", "part");
  let head = commit({ old: 4, asleep: 3, lacks: "no room", isOld: false });
  const has = (names, more) => (push(git), change(now => Object.assign(now, { head, statuses: { [head]: [RED] }, runs: failed(names, more), said: [] })));
  const left = [{ file: "journeys/b.rs", name: "it_waits", kind: "time" }, { file: "journeys/b.rs", name: "it_dozes", kind: "ignored" }, { name: "Contracts › test_a", kind: "skipped", why: "It is small" }];
  has(["old"], { brought: [at("lacks")], left });
  assert.equal(run("7").status, 0);
  const [said] = hub().said;
  assert.match(said, /^- `journeys\/a\.rs lacks`: `journeys\/a\.rs › lacks`: not tried on this computer, because it says: `no room`$/m);
  assert.doesNotMatch(said, /lacks.* of 10|0 of 0/);
  assert.match(said, /\n\nLeft out by the check itself, so nobody knows whether they pass:\n\n- `journeys\/b\.rs › it_waits`: there was no time for it\n- `journeys\/b\.rs › it_dozes`: Rust ignores it\n- `Contracts › test_a`: skipped, because it says: `It is small`\n\n<!-- /);
  assert.deepEqual(playedFor([{ body: said }], head).repeated, [{ place: at("lacks"), here: { of: 0, failed: 0, left: [{ file: RUST.file, name: "lacks", kind: "untried", why: "no room", touched: RUST.file }] } }]);
  // One that main could not try did not fail there.
  has(["asleep"]);
  assert.equal(run("7").status, 1);
  assert.match(hub().said[0], /^\| `journeys\/a\.rs › asleep` \| not tried on this computer: `no systemd` \| not played \| this change \|$/m);
  // Of a safety test that the change touches it is no answer that nobody tried it.
  const before = read("played");
  guards("room: x");
  head = commit({ old: 4, lacks: "no room" });
  has(["old"], { left: [{ file: RUST.file, name: "it_waits", kind: "time", touched: RUST.file }] });
  assert.match(run("7").error, /^The check did not try these, so it stays red:\n {2}`journeys\/a\.rs › it_waits`: there was no time for it\. It is a safety test for room in /);
  assert.deepEqual([read("played"), hub().said], [before, []], "nothing was played for it");
  has(["old"], { brought: [at("lacks")] });
  const { status, error } = run("7");
  assert.deepEqual([status, /Nobody tried a safety test that this change touches\./.test(error)], [1, true], error);
  assert.match(hub().said[0], /\nThe check stays red, because nobody tried these:\n\n- `journeys\/a\.rs › lacks`: not tried on this computer, because it says: `no room`\. It is a safety test for room /);
  // The scripts of an older branch say nothing of that, and then it would look as if it had passed.
  head = commit({ old: 4, lacks: "no room", isOld: true });
  has(["old"], { brought: [at("lacks")] });
  assert.match(run("7").error, new RegExp(`The scripts at ${head.slice(0, 7)} do not say which tests they could not try\\. The branch has to take in trunk\\.`));
  assert.deepEqual([hub().said, trunk.length], [[], 40]);
}));

test("it starts nothing of somebody who may not write here, of no check that is red, nor where the packages are missing", () => inside(({ git, commit, change, run, hub, read, write }) => {
  commit({ old: 4 });
  git("checkout", "--quiet", "-b", "part");
  const head = commit({ old: 4, mine: 1 });
  push(git);
  const all = { head, statuses: { [head]: [RED] }, runs: failed(["old"]), from: 1, may: "write" }, has = more => change(now => Object.assign(now, all, more));
  for (const [more, why] of [[{ from: 2 }, /^#7 comes from /], [{ may: "read" }, /^#7 was opened by somebody, and GitHub does not say that they may write here/],
    [{ statuses: {} }, /^The last quick check of \w{7} is not red/], [{ statuses: { [head]: [{ ...RED, state: "success" }, RED] } }, /is not red/], [{ statuses: { [head]: [{ ...RED, target_url: "x/8" }] } }, /left no names/]]) {
    has(more);
    assert.match(run("7").error, why);
  }
  assert.equal(read("env"), "", "nothing ran");
  has({});
  for (const what of ["browser", "packages"]) {
    write(join(git("rev-parse", "--show-toplevel"), `../no-${what}`), "");
    assert.match(run("7").error, new RegExp(`^The ${what} of the page could not be installed at \\w{7}\\.`));
  }
  assert.deepEqual([read("played"), hub().said], ["", []]);
}));

test("what it starts gets no token of whoever starts it, and builds in a folder of its own", () => inside(({ git, commit, change, run, read, home, write }) => {
  // Whatever somebody set for Git, no script of a branch runs with what they have.
  write(join(git("rev-parse", "--show-toplevel"), "hooks/post-checkout"), `#!/bin/sh\nenv > "${home}-hook"\n`, 0o755);
  git("config", "core.hooksPath", "hooks");
  commit({ old: 4 });
  git("-c", "core.hooksPath=/dev/null", "checkout", "--quiet", "-b", "part");
  const head = commit({ old: 4, mine: 1 });
  push(git);
  change(now => Object.assign(now, { head, statuses: { [head]: [RED] }, runs: failed(["old"]) }));
  assert.equal(run("7").status, 0);
  const all = read("env").trim().split("\n").map(line => JSON.parse(line));
  assert(!existsSync(`${home}-hook`), "a hook ran");
  assert.equal(all.length, 6, "the packages, the browser and the test, twice");
  for (const env of all) {
    assert.deepEqual(["GH_TOKEN", "SSH_AUTH_SOCK", "SOMETHING_NEW", "ORCHARD_HAS_HEAVY_LOCK"].filter(name => name in env), []);
    assert(!Object.values(env).includes("secret"));
    assert.deepEqual([env.HOME, env.CARGO_TARGET_DIR], [home, join(home, ".cache/orchard/on-trunk/target")]);
    assert(env.PLAYWRIGHT_BROWSERS_PATH && env.PATH);
  }
}));

test("it says since which merge a test fails, by halving", () => inside(({ git, commit, change, run, read }) => {
  const all = [0, 0, 0, 0, 3, 3, 3, 3].map((wrong, at) => commit({ it_breaks: wrong, at }, `Merge pull request #${at + 10} from a/b`, `Change ${at}`));
  push(git);
  assert.match(run("since", "journeys/a.rs › it_breaks").error, /^None of the last 50 commits of trunk passed the whole/);
  change(now => now.statuses[all[1]] = [{ context: "Linux", state: "success", description: "Passed the whole: 5 tests" }]);
  assert.match(run("since", "journeys/a.rs › it_breaks").out, new RegExp(`\\nIt fails since #14, Change 4, merged as ${all[4].slice(0, 7)}\\w*\\. The commit before that is ${all[3].slice(0, 7)}\\.`));
  assert(read("played").trim().split("\n").length <= 4, read("played"));
  assert.match(run("since", "journeys/a.rs › it_works").out, /It does not fail at the newest trunk/);
  change(now => now.statuses[all[7]] = [{ context: "Linux", state: "success", description: "Passed the whole: 5 tests" }]);
  assert.match(run("since", "journeys/a.rs › it_breaks").out, /It does not fail at the newest trunk/);
  for (const args of [["since"], ["since", "journeys/a.rs"]]) assert.match(run(...args).error, /^Name the test as the check does/);
  for (const args of [[], ["trunk"]]) assert.match(run(...args).error, /^Usage: /);
}));
