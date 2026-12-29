// Guards rights: a failure counts as one of main only if it was shown there
// node --test scripts/on-trunk.test.mjs
// What on-trunk.mjs plays and what it makes of it, with a repository of its own and stand-ins for GitHub, the lock and the tests.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { commandFor, countIn, failedAt, isOfTrunk, notShown, playedFor } from "./on-trunk.mjs";
import { FAILED, hidden } from "./what-ran.mjs";

const RUST = { file: "journeys/a.rs", name: "it_breaks" }, PAGE = { file: "web/tests/browser/a.spec.ts", name: "a group › one (tap)", project: "phone" };
const HEAD = "a".repeat(40);

test("a failure is of main only if it failed there at least as often, played as often", () => {
  const of = (trunk, here) => isOfTrunk({ trunk: { of: 10, failed: trunk }, here: here === undefined ? undefined : { of: 10, failed: here } });
  assert.deepEqual([of(3, 3), of(10, 2), of(1, 0)], [true, true, true]);
  assert.deepEqual([of(0, 0), of(0, 1), of(1, 2), of(9, 10), of(3, undefined)], [false, false, false, false, false]);
  assert(!isOfTrunk(undefined));
  assert(!isOfTrunk({ trunk: { of: 0, failed: 0 }, here: { of: 0, failed: 0 } }), "it is not there");
  assert(!isOfTrunk({ trunk: { of: 10, failed: 5 }, here: { of: 1, failed: 1 } }), "not as often");
  const trunk = { of: 10, failed: 2 }, played = { tests: [{ ...RUST, trunk, here: trunk }, { ...PAGE, trunk, here: trunk }] };
  assert.deepEqual(notShown([RUST, PAGE], played), []);
  const others = [{ ...RUST, name: "another" }, { ...PAGE, project: "desktop" }];
  assert.deepEqual(notShown([RUST, ...others], played), others);
  assert.deepEqual(notShown([RUST], undefined), [RUST]);
});

test("what failed is read from the last check, and what was played only for exactly this commit", () => {
  const at = (...runs) => failedAt(() => JSON.stringify({ check_runs: runs }), HEAD), put = tests => ({ tests, unnamed: [] }), app = { slug: "github-actions" }, text = what => ({ text: `What it reads:\n\n${hidden(what, "failed")}` });
  assert.deepEqual(at({ id: 1, app, output: text(put([RUST])) }, { id: 3, app, output: text(put([PAGE])) }, { id: 2, app, output: text(put([])) }), put([PAGE]));
  assert.equal(at(), undefined);
  assert.equal(at({ id: 1, app, output: { text: null } }), undefined);
  assert.equal(at({ id: 1, app, output: { text: "no result" } }), undefined);
  assert.equal(at({ id: 1, app: { slug: "another" }, output: text(put([RUST])) }), undefined, "only GitHub's own job says it");
  let asked;
  failedAt((...args) => (asked = args.join(" "), '{"check_runs":[]}'), HEAD);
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
  assert.equal(commandFor({ file: "scripts/a.test.mjs", name: "x" }, "report.json"), undefined);
});

test("only a report that has its end says how often a test failed", () => {
  assert.deepEqual(countIn({ isWhole: true, files: { [RUST.file]: { ran: 10, wrong: 3 } } }, RUST, "/x"), { of: 10, failed: 3 });
  assert.deepEqual(countIn({ isWhole: true, files: {} }, RUST, "/x"), { of: 0, failed: 0 });
  assert.equal(countIn({ isWhole: false, files: { [RUST.file]: { ran: 10, wrong: 3 } } }, RUST, "/x"), undefined);
  const spec = (title, ...tests) => ({ title, file: "a.spec.ts", tests: tests.map(([projectName, status]) => ({ projectName, status })) });
  const said = { errors: [], config: { rootDir: "/x/web/tests/browser" }, suites: [{ title: "a.spec.ts", specs: [spec("other", ["phone", "unexpected"])], suites: [{ title: "a group", specs: [spec("one (tap)", ["phone", "expected"], ["phone", "unexpected"], ["phone", "flaky"], ["phone", "skipped"], ["desktop", "unexpected"])] }] }] };
  assert.deepEqual(countIn(said, PAGE, "/x"), { of: 3, failed: 2 });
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
    for (const name of ["on-trunk.mjs", "what-ran.mjs", "strict.mjs", "guards.mjs", "quick.mjs", "first-wrong.mjs", "chance.mjs", "rust-files.mjs", "trunk.mjs"]) copyFileSync(fileURLToPath(new URL(name, import.meta.url)), (mkdirSync(join(repo, "scripts"), { recursive: true }), join(repo, "scripts", name)));
    // So that these tests hold whatever the real one is called.
    write(join(repo, "scripts/trunk.mjs"), readFileSync(join(repo, "scripts/trunk.mjs"), "utf8").replace(/TRUNK = "\w+"/, 'TRUNK = "trunk"'));
    write(join(repo, RUST.file), "");
    write(join(repo, ".gitignore"), "target\n");
    write(hub, JSON.stringify({ head: "", statuses: {}, runs: [], said: [] }));
    write(join(root, "bin/gh"), `#!${process.execPath}\nconst fs = require("node:fs"), now = JSON.parse(fs.readFileSync(${JSON.stringify(hub)})), args = process.argv.slice(2), sha = /\\w{40}/.exec(args[1])?.[0];
      if (args[0] === "pr" && args[1] === "view") console.log(JSON.stringify({ headRefOid: now.head }));
      else if (args[0] === "pr") { now.said.push(args[args.indexOf("--body") + 1]); fs.writeFileSync(${JSON.stringify(hub)}, JSON.stringify(now)); }
      else if (args[1].includes("check-runs")) console.log(JSON.stringify({ check_runs: now.runs }));
      else console.log(JSON.stringify(now.statuses[sha] ?? []));\n`, 0o755);
    write(join(root, "bin/flock"), `#!/bin/sh\necho "$2" > "${root}/lock"\nshift 2\nexec "$@"\n`, 0o755);
    write(join(root, "bin/lockf"), `#!/bin/sh\necho "$2" > "${root}/lock"\nshift 2\nexec "$@"\n`, 0o755);
    // It stands in for the tests: each name fails as often as the commit says, and one that it does not know never ran.
    write(join(root, "bin/mise"), `#!${process.execPath}\nconst fs = require("node:fs"), args = process.argv.slice(2);
      if (args.includes("install")) process.exit(0);
      const [file, name] = args[args.indexOf("--only") + 1].split(" "), state = JSON.parse(fs.readFileSync("state")), commit = require("node:child_process").execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
      fs.appendFileSync(${JSON.stringify(join(root, "played"))}, commit + " " + name + "\\n");
      if (state === "broken") process.exit(1);
      fs.writeFileSync(args[args.indexOf("--write") + 1], JSON.stringify({ isWhole: true, files: name in state ? { [file]: { ran: 10, wrong: state[name] } } : {} }));\n`, 0o755);
    const run = (...args) => {
      const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/on-trunk.mjs", ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, HOME: home, ORCHARD_HAS_HEAVY_LOCK: "", PATH: [join(root, "bin"), process.env.PATH].join(delimiter) } });
      return { status, out: stdout, error: stderr };
    };
    use({ git, commit, change, run, hub: () => JSON.parse(readFileSync(hub, "utf8")), read: name => existsSync(join(root, name)) ? readFileSync(join(root, name), "utf8") : "", home, write });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const push = git => git("push", "--quiet", "--force", "origin", "trunk:trunk", "HEAD:refs/heads/part");
const failed = (names, unnamed = []) => [{ id: 1, app: { slug: "github-actions" }, output: { text: `x\n\n${hidden({ tests: names.map(name => ({ file: RUST.file, name })), unnamed }, "failed")}` } }];

test("it plays what failed on the newest commit of main and on the change, and writes both down", () => inside(({ git, commit, change, run, hub, read, home, write }) => {
  commit({ old: 9 });
  const trunk = commit({ old: 4, mine: 0, worse: 1 });
  git("checkout", "--quiet", "-b", "part");
  const head = commit({ old: 4, mine: 10, worse: 2, added: 10 });
  push(git);
  change(now => Object.assign(now, { head, runs: failed(["old", "mine", "worse", "added"]) }));
  const { status, out, error } = run("7");
  assert.equal(status, 1);
  assert.match(error, /Not every failure was in trunk before\./);
  assert.match(hub().said[0], /^Answer: /, "otherwise merge.mjs takes it for a possible no");
  const [said] = hub().said, played = playedFor([{ body: said }], head);
  assert.equal(played.trunk, trunk);
  assert.deepEqual(played.tests.map(one => [one.name, one.trunk, one.here]), [["old", { of: 10, failed: 4 }, { of: 10, failed: 4 }], ["mine", { of: 10, failed: 0 }, undefined], ["worse", { of: 10, failed: 1 }, { of: 10, failed: 2 }], ["added", { of: 0, failed: 0 }, undefined]]);
  for (const line of [/^\| journeys\/a\.rs › old \| 4 of 10 \| 4 of 10 \| trunk \|$/m, /› mine \| 0 of 10 \| not played \| this change \|$/m, /› worse \| 1 of 10 \| 2 of 10 \| this change \|$/m, /› added \| not there \| not played \| this change \|$/m]) assert.match(said, line);
  assert.deepEqual(read("played").trim().split("\n"), [...["old", "mine", "worse", "added"].map(name => `${trunk} ${name}`), ...["old", "worse"].map(name => `${head} ${name}`)]);
  assert.equal(read("lock").trim(), join(home, ".cache/orchard/heavy.lock"));
  assert.match(out, /This waits for the lock/);
  change(now => now.runs = failed(["old"]));
  assert.equal(run("7").status, 0, "all of it was there before");
  // Whatever is no name of a test is of the change, and a build that breaks shows nothing.
  change(now => Object.assign(now, { runs: failed(["old"], ["Web"]), said: [] }));
  assert.match(run("7").error, /^In Web more is wrong than the names of tests say/);
  change(now => now.runs = []);
  assert.match(run("7").error, /^No quick check of \w{7} left the names/);
  change(now => now.runs = failed([]));
  assert.match(run("7").error, /^No test failed/);
  change(now => now.runs = failed(["old"]));
  write(join(home, ".cache/orchard/on-trunk/new"), "mine\n");
  assert.match(run("7").error, /^Somebody changed files in /);
  rmSync(join(home, ".cache/orchard/on-trunk/new"));
  git("checkout", "--quiet", "trunk");
  commit("broken");
  push(git);
  assert.match(run("7").error, /^Nobody knows how journeys\/a\.rs › old ended/);
  assert.deepEqual(hub().said, []);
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
