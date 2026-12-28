// node --test scripts/join.test.mjs
// What join.mjs does with a repository of its own, and stand-ins for GitHub, the lock and the checks. On Linux the lane is the real one.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const RUNS = { Mac: "the Mac's part", Linux: "the whole" };
const [here, other] = process.platform === "darwin" ? ["Mac", "Linux"] : ["Linux", "Mac"];
const PASSED = `
== Rust: git: cargo test --test git
test result: ok. 70 passed; 0 failed; 1 ignored; 0 measured; 0 filtered out; finished in 1.00s

pass    1.0 s  Rust: git

== Web: node web/scripts/check.mjs
....
pass 12
fail 0
skipped 2

pass   10.0 s  Web

== Contracts: uv run
Ran 9 tests in 3.1s

OK (skipped=4)

pass    3.1 s  Contracts

== Contract: uv run
Ran 39 tests in 0.1s

OK (skipped=49)

pass    0.4 s  Contract

== Format: cargo fmt

pass    0.2 s  Format

What ran: ${RUNS[here]}, 14.3 s:
pass       1.0 s  Rust: git
pass      10.0 s  Web
pass       3.1 s  Contracts
pass       0.4 s  Contract
pass       0.2 s  Format

Left out, so this is not the whole suite:
  Rust: git, one::two. Not tried: no systemd here
`;
const FAILED = `
== Rust: git: cargo test --test git
it_breaks was wrong
test result: FAILED. 69 passed; 1 failed; 1 ignored; 0 measured; 0 filtered out; finished in 1.00s

FAIL    1.0 s  Rust: git

What ran: ${RUNS[here]}, 1.0 s:
FAIL       1.0 s  Rust: git
not run           Rust: lint
`;

let root, repo, home;
const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: "pipe" }).trim();
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const program = (name, text) => {
  write(join(root, "bin", name), text);
  chmodSync(join(root, "bin", name), 0o755);
};
const hub = () => JSON.parse(readFileSync(join(root, "hub.json"), "utf8"));
const change = (how) => {
  const now = hub();
  how(now);
  write(join(root, "hub.json"), JSON.stringify(now));
};

/** GitHub, as far as join.mjs asks it. */
function gitHub(path) {
  const fs = process.getBuiltinModule("node:fs");
  const now = JSON.parse(fs.readFileSync(path, "utf8"));
  const args = process.argv.slice(2);
  // GitHub gives each the time at which it came. The oldest status is the last, and a result comes right before the first that names it.
  const setTimes = () => {
    const next = () => new Date(Date.UTC(2026, 0, 1, 0, 0, now.clock = (now.clock ?? 0) + 1)).toISOString();
    for (const one of now.statuses.toReversed().filter(one => !one.updated_at)) {
      const [, comment, check] = /(?:#commitcomment-(\d+)|\/runs\/(\d+))$/.exec(one.target_url ?? "") ?? [];
      if (comment && now.comments[comment]) now.comments[comment].created_at ??= next();
      if (check && now.checks[check]) now.checks[check].completed_at ??= next();
      one.updated_at = next();
    }
  };
  setTimes();
  const value = (flag) => args[args.indexOf(flag) + 1];
  const fields = Object.fromEntries(args.flatMap((one, at) => args[at - 1] === "-f" ? [[one.slice(0, one.indexOf("=")), one.slice(one.indexOf("=") + 1)]] : []));
  const answer = (what) => console.log(typeof what === "string" ? what : JSON.stringify(what));
  const [group, what] = args;
  const [, comment] = /\/comments\/(\d+)$/.exec(what) ?? [];
  const [, check] = /\/check-runs\/(\d+)$/.exec(what) ?? [];
  const [, issue] = /\/issues\/(\d+)/.exec(what) ?? [];
  if (now.isIssuesGone && what.includes("/issues")) process.exit(1);
  if (args.includes("--slurp")) process.exit(1); // The gh of Ubuntu 24.04 does not know it.
  if (what.includes("/issues?")) now.issues.filter(one => one.labels.includes("chance")).forEach(answer);
  else if (what.endsWith("/issues")) {
    now.issues.push({ number: now.issues.length + 100, title: fields.title, body: fields.body, labels: [fields["labels[]"]], state: "open", html_url: `https://example.test/issues/${now.issues.length + 100}`, comments: [] });
    answer(now.issues.at(-1));
  } else if (issue && what.endsWith("/comments")) now.issues.find(one => one.number === Number(issue)).comments.push(fields.body);
  else if (issue) Object.assign(now.issues.find(one => one.number === Number(issue)), fields);
  else if (what.includes("/check-runs?")) answer({ check_runs: now.checks.filter(one => what.includes(one.sha) && what.includes(encodeURIComponent(one.name))) });
  else if (what === "comment") (now.said ??= []).push(value("--body"));
  else if (comment) answer(now.comments[comment]);
  else if (check) answer(now.checks[check]);
  else if (what.endsWith("/check-runs")) {
    now.checks.push({ sha: fields.head_sha, name: fields.name, conclusion: fields.conclusion, output: { title: fields["output[title]"], text: fields["output[text]"] } });
    answer({ id: now.checks.length - 1 });
  }
  else if (group === "api") {
    const [, sha, kind] = /(\w{40})\/?(\w*)/.exec(what);
    if (kind === "statuses") answer(now.statuses.filter(one => one.sha === sha));
    else if (what.includes("/statuses/")) now.statuses.unshift({ sha, ...fields });
    else if (kind === "status") answer({ statuses: now.statuses.filter(one => one.sha === sha) });
    else if (fields.body) {
      now.comments.push({ sha, body: fields.body });
      answer({ html_url: `https://example.test/commit/${sha}#commitcomment-${now.comments.length - 1}` });
    } else answer(now.comments.filter(one => one.sha === sha));
  } else if (what === "list") {
    answer(now.pulls.filter(one => (one.state === "OPEN" || value("--state") === "all") && (!args.includes("--head") || one.headRefName === value("--head"))));
  } else if (what === "view") answer(now.pulls.find(one => one.number === Number(args[2])));
  else if (what === "merge") {
    const one = now.pulls.find(one => one.number === Number(args[2]));
    if (value("--match-head-commit") !== one.headRefOid) process.exit(1);
    one.state = "MERGED";
  } else {
    now.text = fs.readFileSync(0, "utf8");
    answer("https://example.test/pull");
  }
  setTimes();
  fs.writeFileSync(path, JSON.stringify(now));
}

/** Makes a pull request that changes one file, from `next` or from another commit. */
function pull(number, file, text, more = {}) {
  const headRefName = `part/${number}`;
  git("checkout", "--quiet", "-B", headRefName, more.from ?? "origin/next");
  write(join(repo, file), text);
  git("add", ".");
  git("commit", "--quiet", "-m", `Change ${file}`);
  git("push", "--quiet", "--force", "origin", headRefName);
  const headRefOid = git("rev-parse", "HEAD");
  git("checkout", "--quiet", "--detach", "origin/next");
  const one = { number, title: `Part ${number}`, headRefName, headRefOid, baseRefName: "next", isDraft: false, state: "OPEN", ...more };
  change(now => now.pulls = [...now.pulls.filter(one => one.number !== number), one]);
  return headRefOid;
}
const checkSays = (text, code = 0, more = PUTS_DOWN()) => write(join(root, "check"), `cat <<'END'\n${text}\nEND\n${more}\nexit ${code}\n`);
/** What check.mjs leaves for join.mjs. HERE is the commit that it runs on. */
const PUTS_DOWN = (given = {}) => {
  const result = JSON.stringify({ what: RUNS[here], commit: "HERE", passed: { HERE: ["Web", "journeys/taps.rs"] }, failed: {}, notRun: [], ...given });
  return `cat <<'END' | sed "s/HERE/$(git rev-parse HEAD)/g" > "$ORCHARD_JOIN_LOG.json"\n${result}\nEND`;
};
const resultOf = (at) => JSON.parse(/<!-- result (.*) -->$/.exec(hub().comments.at(at).body)[1]);
/** Goes on with the joint branch, as somebody who repairs something there. */
function repair() {
  git("checkout", "--quiet", "--detach", atOrigin("train/one"));
  git("commit", "--quiet", "--allow-empty", "-m", "Repair");
  git("push", "--quiet", "origin", "HEAD:train/one");
  const sha = git("rev-parse", "HEAD");
  change(now => now.pulls.find(one => one.number === 9).headRefOid = sha);
  return sha;
}
const logOf = (sha, more, name = "one") => {
  const folder = join(home, ".cache/orchard/join");
  const its = readdirSync(folder).filter(file => file.startsWith(`${name}-${sha.slice(0, 7)}-`) && file.endsWith(`.log${more}`));
  // By time, because the names end with the ID of a process, and those begin again after the highest.
  return readFileSync(its.map(file => join(folder, file)).toSorted((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs).at(-1), "utf8");
};
const typesSay = (text) => write(join(root, "types"), text);

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "join-")));
  [repo, home] = [join(root, "repo"), join(root, "home")];
  write(join(home, ".gitconfig"), "[user]\nname = Somebody\nemail = somebody@example.test\n");
  mkdirSync(join(home, ".cache/orchard"), { recursive: true });
  execFileSync("git", ["init", "--quiet", "--bare", join(root, "origin")]);
  execFileSync("git", ["init", "--quiet", "-b", "next", repo]);
  git("config", "user.name", "Somebody");
  git("config", "user.email", "somebody@example.test");
  git("remote", "add", "origin", join(root, "origin"));
  write(join(repo, "shared.txt"), "first\n");
  write(join(repo, "types.txt"), "types\n");
  mkdirSync(join(repo, "scripts"));
  for (const name of ["join.mjs", "lane.mjs", "what-ran.mjs", "first-wrong.mjs", "chance.mjs", "chance-issues.mjs", "repeat.mjs", "on-a-mac.mjs", "rust-files.mjs"]) copyFileSync(fileURLToPath(new URL(name, import.meta.url)), join(repo, "scripts", name));
  git("add", ".");
  git("commit", "--quiet", "-m", "Begin");
  git("push", "--quiet", "origin", "next");
  git("fetch", "--quiet", "origin");

  write(join(root, "hub.json"), JSON.stringify({ pulls: [], statuses: [], comments: [], checks: [], issues: [] }));
  program("gh", `#!${process.execPath}\n(${gitHub})(${JSON.stringify(join(root, "hub.json"))});\n`);
  for (const name of ["lockf", "flock"]) {
    program(name, `#!/bin/sh\ncase "$1" in -k|-o) shift ;; esac\nshift\necho $PPID > "${root}/asked-by"\nexec "$@"\n`);
  }
  program("mise", `#!/bin/sh
[ "$CARGO_TARGET_DIR" = "$PWD/target" ] || { echo "It shares a build folder"; exit 9; }
case "$*" in
  *"cargo test"*) . "${root}/types" ;;
  *"playwright install"*) mkdir -p "$PLAYWRIGHT_BROWSERS_PATH/chromium" ;;
  *check.mjs*--mac*) [ "$(uname)" = Darwin ] || { echo "No Mac"; exit 9; }
    echo "$*" > "${root}/asked"
    . "${root}/check" ;;
  *--browser*) echo "$*" > "${root}/asked"
    [ "$(uname)" != Darwin ] || { echo "Only its part belongs to a Mac"; exit 9; }
    [ -d "${home}/.cache/ms-playwright/chromium" ] || { echo "No browser"; exit 9; }
    . "${root}/check" ;;
esac
`);
  typesSay("echo 'test result: ok. 1 passed; 0 failed'");
  checkSays(PASSED);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(...args) {
  const env = { ...process.env, HOME: home, CARGO_TARGET_DIR: join(root, "shared"), PLAYWRIGHT_BROWSERS_PATH: undefined, GITHUB_SERVER_URL: "https://example.test", GITHUB_REPOSITORY: "a/b", PATH: [join(root, "bin"), process.env.PATH].join(delimiter) };
  const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/join.mjs", ...args], { cwd: repo, env, encoding: "utf8" });
  return { code: status, out: stdout, error: stderr };
}
function works(...args) {
  const ran = run(...args);
  assert.equal(ran.code, 0, ran.out + ran.error);
  return ran.out;
}
const refuses = (pattern, ...args) => refusesWith(1, pattern, ...args);
function refusesWith(code, pattern, ...args) {
  const ran = run(...args);
  assert.equal(ran.code, code, ran.out);
  assert.match(ran.error, pattern);
}
const atOrigin = (branch) => git("ls-remote", "origin", `refs/heads/${branch}`).split("\t")[0];
function nothingWasMade() {
  assert.equal(atOrigin("train/one"), "");
  assert.equal(git("worktree", "list").split("\n").length, 1);
  assert(!existsSync(join(home, ".cache/orchard/join/one")));
}
/** A joint pull request, #9, of two parts. */
function train() {
  pull(1, "a.txt", "a\n");
  pull(2, "b.txt", "b\n");
  works("make", "one", "1", "2");
  const headRefOid = atOrigin("train/one");
  change(now => now.pulls.push({ number: 9, title: "Joint", headRefName: "train/one", headRefOid, baseRefName: "next", isDraft: false, state: "OPEN" }));
  return headRefOid;
}
const passedOn = (name, sha, runs = RUNS[name], given = {}) => change((now) => {
  const result = { what: runs, commit: sha, passed: { [sha]: ["Web", "Contracts"] }, failed: {}, notRun: [], ...given };
  now.comments.push({ sha, body: `Said\n\n<!-- result ${JSON.stringify(result)} -->` });
  now.statuses.unshift({ sha, context: `join/${name}: ${runs}`, state: "success", description: "5 passed", target_url: `https://example.test/#commitcomment-${now.comments.length - 1}` });
});
/** What each half of a whole check with four steps says. */
const HALVES = {
  "all but the pages": sha => ({ passed: { [sha]: ["Rust: the tests", "Contracts"] }, elsewhere: ["Web", "Web: the real Host"] }),
  "the pages": sha => ({ passed: { [sha]: ["Web", "Web: the real Host"] }, elsewhere: ["Rust: the tests", "Contracts"] }),
};
const [REST, PAGES] = Object.keys(HALVES);
const halfOn = (sha, runs, given = {}) => passedOn("Linux", sha, runs, { ...HALVES[runs](sha), ...given });
/** GitHub gives each status the time at which it came. */
const says = (sha, context, state) => change(now => now.statuses.unshift({ ...now.statuses.find(one => one.sha === sha && one.context === context), state, updated_at: undefined }));
const isMerged = () => hub().pulls.find(one => one.number === 9).state === "MERGED";

test("status says what stands on what and what conflicts", () => {
  const first = pull(1, "shared.txt", "mine\n");
  pull(2, "b.txt", "b\n", { from: first });
  pull(3, "c.txt", "c\n", { baseRefName: "part/2", isDraft: true });
  pull(4, "d.txt", "d\n", { baseRefName: "main" });
  const next = pull(5, "shared.txt", "theirs\n");
  git("push", "--quiet", "origin", `${next}:next`);
  const lines = works("status").split("\n");
  assert.match(lines[1], /^#1 .* conflicts .*Part 1$/);
  assert.match(lines[2], /conflicts in shared\.txt/);
  assert.match(lines[3], /^#2 .* conflicts .* #1 +Part 2$/);
  assert.match(lines[5], /^#3 .* joins .* draft .* #2 +Part 3$/);
  assert(!lines.some(line => line.startsWith("#4")), "it goes into main");
});

test("it asks GitHub over HTTPS, also in a copy that was made over SSH", () => {
  for (const url of ["git@github.com:somebody/some.git", "ssh://git@github.com/somebody/some.git"]) {
    git("config", "remote.origin.url", url);
    // Nobody listens there, so nothing leaves this computer.
    git("config", "http.proxy", "http://127.0.0.1:9");
    git("config", "core.sshCommand", `touch "${root}/ssh"; false`);
    refuses(/https:\/\/github\.com\/somebody\/some\.git/, "check", "one");
    assert(!existsSync(join(root, "ssh")));
  }
});

test("make joins the present heads in their order, with the types that belong to all of them", () => {
  const heads = [pull(2, "b.txt", "b\n"), pull(1, "a.txt", "a\n")];
  typesSay("echo both > types.txt; echo 'test result: ok. 1 passed; 0 failed'");
  works("make", "one", "2", "1");
  git("fetch", "--quiet", "origin", "train/one");
  const log = git("log", "--first-parent", "--reverse", "--format=%s", "origin/next..FETCH_HEAD").split("\n");
  assert.deepEqual(log, ["Join #2: Part 2", "Join #1: Part 1", "Write the page's types for all of them together"]);
  for (const head of heads) git("merge-base", "--is-ancestor", head, "FETCH_HEAD");
  assert.equal(git("show", "FETCH_HEAD:types.txt"), "both");
});

test("make says which others come along", () => {
  const first = pull(1, "a.txt", "a\n");
  pull(2, "b.txt", "b\n", { from: first });
  assert.match(works("make", "one", "2"), /bring this along: #1: Part 1/);
  works("open", "one");
  assert.match(hub().text, /- #1: Part 1 \(came along with another\)/);
});

test("make leaves nothing behind after a conflict", () => {
  pull(1, "shared.txt", "mine\n");
  pull(2, "shared.txt", "theirs\n");
  refuses(/#2 conflicts [^]*\n {2}shared\.txt\n/, "make", "one", "1", "2");
  nothingWasMade();
});

test("make takes no head that is old, no draft and nothing that goes elsewhere", () => {
  const old = pull(1, "a.txt", "a\n");
  pull(1, "a.txt", "newer\n", { from: old });
  change(now => now.pulls[0].headRefOid = old);
  refuses(/its branch is at/, "make", "one", "1");
  pull(2, "b.txt", "b\n", { isDraft: true });
  refuses(/#2 is a draft/, "make", "one", "2");
  pull(3, "c.txt", "c\n", { baseRefName: "main" });
  refuses(/goes into main/, "make", "one", "3");
  nothingWasMade();
});

test("make leaves nothing behind if no test wrote the types", () => {
  pull(1, "a.txt", "a\n");
  typesSay("echo 'test result: ok. 0 passed; 0 failed'");
  refuses(/types could not be written/, "make", "one", "1");
  nothingWasMade();
});

test("make never moves a branch that is there", () => {
  const commit = train();
  pull(3, "c.txt", "c\n");
  rmSync(join(home, ".cache/orchard/join/one"), { recursive: true });
  refuses(/There is a train\/one/, "make", "one", "3");
  assert.equal(atOrigin("train/one"), commit);
});

test("check counts all kinds of tests and writes that down on the commit", () => {
  const sha = train();
  const out = works("check", "one");
  assert.match(out, /87 passed, 0 failed, 56 skipped/);
  assert.match(out, /not by a test that ran: Contract, Format\n/);
  assert.match(out, /Not tried: no systemd here/);
  const [{ description, ...status }] = hub().statuses;
  assert.deepEqual([status.sha, status.context, status.state], [sha, `join/${here}: ${RUNS[here]}`, "success"]);
  assert.equal(description, "87 passed, 0 failed, 56 skipped");
  assert.deepEqual(resultOf(0), { what: RUNS[here], commit: sha, passed: { [sha]: ["Web", "journeys/taps.rs"] }, failed: {}, notRun: [], seen: [] });
  assert.match(readFileSync(join(root, "asked"), "utf8"), here === "Mac" ? /--mac --joint --repeated \S+ --write \S+ --known / : /--browser --joint --repeated \S+ --write \S+ --known /);
  works("open", "one");
  assert.match(hub().text, /#1: Part 1\n- #2: Part 2\n[^]*87 passed/);
  assert.doesNotMatch(hub().text, /<!--/);
  assert.match(hub().text, new RegExp(`\\*\\*${here}, ${RUNS[here]}, at `));
  assert.match(hub().text, new RegExp(`\\*\\*${other}, ${RUNS[other]}:\\*\\* no result`));
});

for (const [name, text, code, says, more] of [
  ["a test fails", FAILED, 1, /\*\*Rust: git\*\*[^]*it_breaks was wrong[^]*Not run, .*: Rust: lint/],
  ["it stops before the end", "no such option", 2, /ended with 2[^]*no such option/],
  ["it ends well without a test", "", 0, /0 passed/],
  ["it ran another part", PASSED.replace(RUNS[here], RUNS[other]), 0, new RegExp(`It ran ${RUNS[other]}, and not ${RUNS[here]}`)],
  ["it ran only what a change needs", PASSED.replace(RUNS[here], "only what the changes need"), 0, /It ran only what the changes need, and not/],
  ["it leaves no result to read again", PASSED, 0, /not say of every step where it ran/, " "],
  ["a step of it ran nowhere", PASSED, 0, /not say of every step where it ran/, PUTS_DOWN({ notRun: ["Contracts"] })],
  ["its result is of another commit", PASSED, 0, /not say of every step where it ran/, PUTS_DOWN({ commit: "0".repeat(40) })],
  ["it counts on a commit where nothing ran", PASSED, 0, /not say of every step where it ran/, PUTS_DOWN({ passed: { HERE: ["Web"], ["1".repeat(40)]: ["Contracts"] } })],
  ["it does not say what ran", PASSED.replace("What ran: ", "All of it: "), 0, /FAILED/],
]) {
  test(`check writes down a failure if ${name}`, () => {
    train();
    checkSays(text, code, more);
    const ran = run("check", "one");
    assert.equal(ran.code, 1);
    assert.match(ran.out, says);
    assert.equal(hub().statuses[0].state, "failure");
  });
}

test("check goes on from the nearest result of its own kind, and says where the rest ran", () => {
  const first = train();
  passedOn(other, first);
  checkSays(FAILED, 1, PUTS_DOWN({ passed: { HERE: ["Web", "journeys/taps.rs"] }, failed: { "journeys/one.rs": ["it_breaks > now --> then"] }, notRun: ["Rust: lint"] }));
  const failed = run("check", "one");
  assert.equal(failed.code, 1);
  assert.match(failed.out, /Failed in journeys\/one\.rs:\n~+\nit_breaks/);
  assert.deepEqual(resultOf(-1).failed, { "journeys/one.rs": ["it_breaks > now --> then"] });
  assert.equal(hub().comments.at(-1).body.split("<!--")[1].split("-->").length, 2, "GitHub would show what comes after the first one");
  repair();
  const second = repair();
  checkSays(PASSED, 0, PUTS_DOWN({ passed: { [first]: ["Web", "journeys/taps.rs"], HERE: ["journeys/one.rs", "Rust: lint"] } }));
  const out = works("check", "one");
  assert.match(out, new RegExp(`Goes on from the result of ${first.slice(0, 7)}`));
  assert.match(readFileSync(join(root, "asked"), "utf8"), /--after \S+\.before\.json/);
  const given = JSON.parse(logOf(second, ".before.json"));
  assert.deepEqual([given.commit, given.notRun], [first, ["Rust: lint"]]);
  assert.match(hub().comments.at(-1).body, new RegExp(`Not run again, because it passed at ${first.slice(0, 7)} .*: Web, 1 files of tests`));
  works("check", "one", "--whole");
  assert.doesNotMatch(readFileSync(join(root, "asked"), "utf8"), /--after/);
});

test("check goes on from nothing that nobody can read, and from no step that ran nowhere", () => {
  const first = train();
  passedOn(here, first);
  change(now => now.comments[0].body = "**passed**");
  works("check", "one");
  assert.doesNotMatch(readFileSync(join(root, "asked"), "utf8"), /--after/);
  const second = repair();
  passedOn(here, second, RUNS[here], { passed: { [second]: ["Contracts"], [first]: ["Web", "Format"] } });
  works("check", "one");
  const given = JSON.parse(logOf(second, ".before.json"));
  assert.deepEqual(given.passed, { [second]: ["Contracts"], [first]: ["Web"] }, "no result says that Format ran there");
});

test("check writes nothing down if the files changed meanwhile", () => {
  train();
  checkSays(PASSED, 0, "echo changed > shared.txt");
  refuses(/belongs to no commit/, "check", "one");
  assert.deepEqual(hub().statuses, []);
  refuses(/Somebody changed files/, "check", "one");
});

test("check writes nothing down if somebody stops it", () => {
  train();
  // On Linux the lane asked for the lock, and join.mjs for the lane.
  const above = here === "Linux" ? `pid=$(ps -o ppid= -p $pid)\n` : "";
  write(join(root, "check"), `pid=$(cat "${root}/asked-by")\n${above}kill -TERM $pid\nsleep 30\n`);
  refusesWith(76, /Stopped before the end/, "check", "one");
  assert.deepEqual([hub().statuses, hub().comments], [[], []]);
});

test("a check that a newer one replaces, or that something cuts, writes nothing down", { skip: here === "Mac" && "A Mac has no lane" }, () => {
  const sha = train();
  const claim = "$HOME/.cache/orchard/lane/branch-*.json";
  checkSays(PASSED, 0, `${PUTS_DOWN()}\necho '{"own":"another","commit":"${"2".repeat(40)}"}' > "$(ls ${claim})"\nsleep 30`);
  refusesWith(75, /took its place/, "check", "one");
  assert.deepEqual([hub().statuses, hub().comments], [[], []]);
  checkSays(PASSED, 0, `${PUTS_DOWN()}\nkill -KILL $$`);
  refusesWith(76, /no result/, "check", "one");
  assert.deepEqual([hub().statuses, hub().comments], [[], []]);
  checkSays(PASSED);
  works("check", "one");
  assert.equal(resultOf(0).commit, sha);
});

test("a pass counts also if another check of the same commit begins before it was read", () => {
  const sha = train();
  // An older join.mjs emptied files of this name in its turn, as soon as the lane let this one go.
  checkSays(PASSED, 0, `${PUTS_DOWN()}\nfor one in "$HOME"/.cache/orchard/join/one-${sha.slice(0, 7)}.log*; do : > "$one"; done`);
  works("check", "one");
  assert.equal(hub().statuses[0].state, "success");
});

test("a check of a branch that moved on meanwhile does not begin", () => {
  train();
  const now = atOrigin("train/one");
  // The push comes while GitHub is asked for the last result.
  const real = readFileSync(join(root, "bin/gh"), "utf8");
  write(join(root, "bin/gh-real"), real);
  chmodSync(join(root, "bin/gh-real"), 0o755);
  program("gh", `#!/bin/sh\ncd "${repo}" && [ "$(git ls-remote origin refs/heads/train/one | cut -f1)" = ${now} ] && git push --quiet --force origin origin/next:train/one\nexec "${root}/bin/gh-real" "$@"\n`);
  refuses(/moved on/, "check", "one");
  assert.deepEqual(hub().statuses, []);
});

test("GitHub checks in its own copy, and only the commit that the branch has now", { skip: here === "Mac" && "GitHub starts nothing on a Mac" }, () => {
  const sha = train();
  refusesWith(76, /this copy is not/, "check", "one", "--here");
  assert.deepEqual(hub().statuses, []);
  git("checkout", "--quiet", "--detach", sha);
  rmSync(join(home, ".cache/orchard/join/one"), { recursive: true });
  write(join(repo, ".git/info/exclude"), "target\n");
  works("check", "one", "--here");
  const [{ context, state, target_url }] = hub().statuses, [{ name, conclusion }] = hub().checks;
  assert.deepEqual([context, state, target_url, name, conclusion], ["join/Linux: the whole", "success", "https://example.test/a/b/runs/0", "Details of join/Linux: the whole", "success"]);
  assert.deepEqual(hub().comments, []);
  assert(!existsSync(join(home, ".cache/orchard/join/one")));

  // The text and the merge take it like a comment, and only if it says all that a comment has to.
  works("open", "one");
  assert.match(hub().text, /\*\*Linux, the whole, at \w+: passed\.\*\*/);
  passedOn(other, sha);
  const { text } = hub().checks[0].output, changed = (from, to) => change(now => now.checks[0].output.text = text.replace(from, to));
  for (const [from, to] of [[/<!-- result .*$/s, ""], [`"commit":"${sha}"`, `"commit":"${"1".repeat(40)}"`], ['"notRun":[]', '"notRun":["Web"]'], ['"what":"the whole"', '"what":"only what the changes need"']]) {
    assert(text.replace(from, to) !== text);
    changed(from, to);
    refuses(/does not say of every step/, "merge", "9");
  }
  assert(!isMerged());
  changed("", "");
  works("merge", "9");
  assert(isMerged());
});

test("the text of a joint pull request has a failure that GitHub found after somebody's own check passed", { skip: here === "Mac" && "GitHub starts nothing on a Mac" }, () => {
  const sha = train();
  works("check", "one");
  git("checkout", "--quiet", "--detach", sha);
  write(join(repo, ".git/info/exclude"), "target\n");
  checkSays(FAILED, 1, PUTS_DOWN({ passed: {}, failed: { "Rust: git": [] }, notRun: ["Rust: lint"] }));
  assert.equal(run("check", "one", "--here").code, 1);
  works("open", "one");
  assert.match(hub().text, /\*\*Linux, the whole, at \w+: passed\.[\s\S]*\*\*Linux, the whole, at \w+: FAILED\./);
});

test("merge needs a passed result of both computers", () => {
  const sha = train();
  passedOn("Mac", sha);
  refuses(/Linux has no result/, "merge", "9");
  passedOn("Linux", sha);
  change(now => now.statuses.unshift({ ...now.statuses[0], state: "failure" }));
  refuses(/Linux did not pass/, "merge", "9");
  assert(!isMerged());
  passedOn("Linux", sha);
  assert.match(works("merge", "9"), /#9 is merged/);
  assert(isMerged());
});

test("merge takes two halves of the whole from two computers, and names what each says", () => {
  const sha = train();
  passedOn("Mac", sha);
  halfOn(sha, REST);
  refuses(/Linux has no result of the pages for .*only both halves/, "merge", "9");
  halfOn(sha, PAGES);
  assert.deepEqual(JSON.parse(works("halves", sha)), { state: "success", says: "all but the pages: 5 passed. the pages: 5 passed" });
  assert.match(works("merge", "9"), /Linux, the whole: all but the pages: 5 passed\. the pages: 5 passed/);
  assert(isMerged());
});

test("merge takes no half for the whole, and none that is lost, of another commit or red", () => {
  const first = train();
  halfOn(first, PAGES);
  const sha = repair(), [rest, pages] = [REST, PAGES].map(runs => `join/Linux: ${runs}`);
  passedOn("Mac", sha);
  halfOn(sha, REST);
  // The other half passed, but on the commit before.
  refuses(/Linux has no result of the pages/, "merge", "9");
  halfOn(sha, PAGES);
  change(now => now.statuses[0].target_url = now.statuses.find(one => one.sha === first && one.context === pages).target_url);
  refuses(/The two halves are not the whole/, "merge", "9");
  halfOn(sha, PAGES);
  for (const [context, state, why] of [[pages, "pending", /has no result of the pages/], [pages, "error", /did not pass the pages/], [rest, "failure", /did not pass all but the pages/]]) {
    const before = hub().statuses;
    says(sha, context, state);
    refuses(why, "merge", "9");
    assert.equal(JSON.parse(works("halves", sha)).state, state);
    change(now => now.statuses = before);
  }
  // A half that calls itself the whole.
  change(now => now.statuses = now.statuses.filter(one => !one.context.startsWith("join/Linux")));
  passedOn("Linux", sha, RUNS.Linux, HALVES[REST](sha));
  refuses(/Linux does not say of every step/, "merge", "9");
  assert(!isMerged());
});

test("merge takes no two halves without a step that either of them knows", () => {
  const sha = train();
  passedOn("Mac", sha);
  for (const [runs, given] of [
    [PAGES, { passed: { [sha]: ["Web"] } }],
    // Only one of the two knows the step that is in neither.
    [PAGES, { elsewhere: ["Rust: the tests", "Contracts", "Rust: a new one"] }],
    [REST, { notRun: ["Rust: lint"] }], [REST, { failed: { "Rust: lint": [] } }], [REST, { elsewhere: undefined }], [PAGES, { commit: "0".repeat(40) }],
  ]) {
    for (const one of [REST, PAGES]) halfOn(sha, one, one === runs ? given : {});
    refuses(/The two halves are not the whole/, "merge", "9");
    assert.equal(JSON.parse(works("halves", sha)).state, "failure");
  }
  halfOn(sha, PAGES, { passed: { [sha]: ["Web"] } });
  halfOn(sha, REST);
  refuses(/In neither half: Web: the real Host/, "merge", "9");
  assert(!isMerged());
});

test("of a whole and two halves the later one counts, and a half from before the whole is none", () => {
  const sha = train(), whole = `join/Linux: ${RUNS.Linux}`;
  passedOn("Mac", sha);
  halfOn(sha, PAGES);
  passedOn("Linux", sha);
  says(sha, whole, "failure");
  refuses(/Linux did not pass the whole/, "merge", "9");
  // Otherwise the old pages would hide what failed after them.
  halfOn(sha, REST);
  refuses(/has no result of the pages/, "merge", "9");
  passedOn("Linux", sha);
  says(sha, `join/Linux: ${PAGES}`, "failure");
  refuses(/did not pass the pages|has no result of all but the pages/, "merge", "9");
  passedOn("Linux", sha);
  assert.match(works("merge", "9"), /Linux, the whole: 5 passed/);
});

test("a check runs one half, goes on from what both said, and says that it runs", { skip: here === "Mac" && "Only Linux shares the whole" }, () => {
  const first = train();
  halfOn(first, REST);
  halfOn(first, PAGES, { passed: { [first]: ["Web"] }, failed: { "Web: the real Host": [] } });
  says(first, `join/Linux: ${PAGES}`, "failure");
  const sha = repair(), report = PASSED.replace(RUNS.Linux, PAGES), its = PUTS_DOWN({ what: PAGES, passed: { [first]: ["Web"], HERE: ["Web: the real Host"] }, elsewhere: ["Rust: the tests", "Contracts"] });
  checkSays(report, 0, `cp "${join(root, "hub.json")}" "${join(root, "meanwhile.json")}"
${its}`);
  works("check", "one", "--half", "pages");
  assert.match(readFileSync(join(root, "asked"), "utf8"), /--browser --joint --half pages .*--after/);
  const before = JSON.parse(logOf(sha, ".before.json"));
  assert.deepEqual([before.passed[first].toSorted(), Object.keys(before.failed)], [["Contracts", "Rust: the tests", "Web"], ["Web: the real Host"]]);
  const during = JSON.parse(readFileSync(join(root, "meanwhile.json"), "utf8")).statuses[0], now = hub().statuses[0];
  assert.deepEqual([during.context, during.state, now.context, now.state], [`join/Linux: ${PAGES}`, "pending", `join/Linux: ${PAGES}`, "success"]);
  assert.match(hub().comments.at(-1).body, /^\*\*Linux, the pages, at \w{7}: passed\.\*\*/);
  // The same again: what it said before stays readable while it runs, and no longer counts.
  checkSays(report, 0, `cp "${join(root, "hub.json")}" "${join(root, "meanwhile.json")}"
${its}`);
  works("check", "one", "--half", "pages");
  assert.deepEqual([JSON.parse(readFileSync(join(root, "meanwhile.json"), "utf8")).statuses[0]].map(({ state, target_url }) => [state, target_url]), [["pending", now.target_url]]);
  works("open", "one");
  assert.match(hub().text, /\*\*Linux, all but the pages:\*\* no result[^]*\*\*Linux, the pages, at/);
  // What ran as something else is no half.
  checkSays(PASSED, 0, its);
  assert.equal(run("check", "one", "--half", "pages").code, 1);
  for (const wrong of [["--half"], ["--half", "whole"], ["--half", "constructor"]]) refuses(/--half rest or --half pages/, "check", "one", ...wrong);
});

test("merge takes no part of a computer for another one", () => {
  const sha = train();
  passedOn("Linux", sha);
  passedOn("Mac", sha, RUNS.Linux);
  refuses(/Mac has no result of the Mac's part/, "merge", "9");
  passedOn("Mac", sha);
  change(now => now.statuses = now.statuses.filter(one => !one.context.startsWith("join/Linux")));
  passedOn("Linux", sha, RUNS.Mac);
  refuses(/Linux has no result of the whole/, "merge", "9");
  change(now => now.statuses.forEach(one => one.context = one.context.split(":")[0]));
  refuses(/has no result/, "merge", "9");
  assert(!isMerged());
});

test("merge takes what passed on an earlier commit only if it ran right there", () => {
  const first = train();
  for (const name of ["Mac", "Linux"]) passedOn(name, first);
  const second = repair();
  passedOn("Mac", second);
  const linux = passed => passedOn("Linux", second, RUNS.Linux, { passed });
  linux({ [first]: ["Web"], [second]: ["Format"] });
  passedOn("Linux", first, RUNS.Linux, { passed: { [first]: ["Contracts"] }, failed: { Web: [] } });
  refuses(/Linux says that "Web" passed at/, "merge", "9");
  const elsewhere = pull(5, "later.txt", "later\n");
  passedOn("Linux", elsewhere);
  linux({ [elsewhere]: ["Web"], [second]: ["Format"] });
  refuses(/Linux says that "Web" passed at/, "merge", "9");
  linux({ [first]: ["Contracts"], [second]: ["Web"] });
  assert.match(works("merge", "9"), new RegExp(`Passed at ${first.slice(0, 7)}, .*: Contracts`));
  assert(isMerged());
});

test("merge takes no result with a step that did not pass, or that nobody can read", () => {
  const sha = train();
  passedOn("Mac", sha);
  for (const given of [{ failed: { Web: [] } }, { notRun: ["Web"] }, { passed: {} }, { commit: "0".repeat(40) }, { what: RUNS.Mac }]) {
    passedOn("Linux", sha, RUNS.Linux, given);
    refuses(/Linux does not say of every step/, "merge", "9");
  }
  change(now => now.statuses[0].target_url = "https://example.test");
  refuses(/Linux does not say of every step/, "merge", "9");
  assert(!isMerged());
});

test("what a test says is never taken for a result", () => {
  const sha = train();
  const claims = `<!-- result ${JSON.stringify({ what: RUNS[here], commit: sha, passed: { [sha]: ["All"] }, failed: {}, notRun: [] })} -->`;
  checkSays(FAILED.replace("it_breaks was wrong", claims), 1, "");
  assert.equal(run("check", "one").code, 1);
  assert.doesNotMatch(hub().comments[0].body, /<!--/);
  passedOn(other, sha);
  passedOn(here, sha, RUNS[here], { notRun: ["Web"] });
  change(now => now.comments.at(-1).body = `${claims}\n\n${now.comments.at(-1).body}`);
  refuses(/does not say of every step/, "merge", "9");
  change(now => now.comments.at(-1).body = `Said\n\n${claims}\n\nand more`);
  refuses(/does not say of every step/, "merge", "9");
  assert(!isMerged());
});

test("merge takes no result of another commit", () => {
  const sha = train();
  for (const name of ["Mac", "Linux"]) passedOn(name, sha);
  git("checkout", "--quiet", "--detach", sha);
  git("commit", "--quiet", "--allow-empty", "-m", "One more");
  git("push", "--quiet", "origin", "HEAD:train/one");
  refuses(/has moved on/, "merge", "9");
  change(now => now.pulls.find(one => one.number === 9).headRefOid = git("rev-parse", "HEAD"));
  refuses(/Mac has no result/, "merge", "9");
  assert(!isMerged());
});

test("merge says what came into next after the tests", () => {
  const sha = train();
  for (const name of ["Mac", "Linux"]) passedOn(name, sha);
  git("push", "--quiet", "origin", `${pull(5, "later.txt", "later\n")}:next`);
  assert.match(works("merge", "9"), /next got 1 commits meanwhile/);
});

const linuxSays = (sha, state, description) => change(now => now.statuses.unshift({ sha, context: "Linux", state, description }));

test("a check is told which pull requests have repeated their tests themselves", () => {
  const sha = train(), [one, two] = hub().pulls.map(one => one.headRefOid);
  const told = () => {
    works("check", "one", "--whole");
    assert.match(readFileSync(join(root, "asked"), "utf8"), /--repeated \S+\.repeated\.json /);
    return JSON.parse(logOf(sha, ".repeated.json"));
  };
  linuxSays(one, "success", "Passed the quick check: 12 tests, 0 skipped. No permission to merge");
  linuxSays(two, "failure", "Failed: Web");
  assert.deepEqual(told(), [one]);
  linuxSays(one, "pending", "The check runs, or waits in the lane.");
  assert.deepEqual(told(), [one], "a check once more takes nothing away before it has a result");
  linuxSays(two, "success", "Passed only what the changes need: 12 tests, 0 skipped");
  linuxSays(one, "failure", "Failed: Web");
  assert.deepEqual(told(), [two], "also in the words from before");
  linuxSays(two, "success", "Passed the whole, for the joint merge");
  assert.deepEqual(told(), []);
});

test("merge takes nothing while next is really red, except what repairs it", () => {
  const first = git("rev-parse", "origin/next"), sha = train();
  for (const name of [here, other]) passedOn(name, sha);
  linuxSays(first, "failure", "Red, and real: Browser: test:host");
  refuses(new RegExp(`next is red at ${first.slice(0, 7)}, and that is real: Red, and real: Browser: test:host\\. Nothing else merges`), "merge", "9");
  // Whoever starts its check again repairs nothing, and an older commit that passed says nothing about this one.
  linuxSays(first, "pending", "The check runs, or waits in the lane.");
  refuses(/next is red at/, "merge", "9");
  linuxSays(first, "pending", "So far: Web failed. The rest still runs.");
  refuses(/next is red at/, "merge", "9");
  linuxSays(first, "error", "No result: it was stopped or cut before its end");
  refuses(/next is red at/, "merge", "9");
  linuxSays(first, "success", "Passed the quick check: 12 tests, 0 skipped. No permission to merge");
  refuses(/next is red at/, "merge", "9");
  // A later commit without a result changes nothing about that, nor one that only passed as a branch.
  git("checkout", "--quiet", "--detach", "origin/next");
  git("commit", "--quiet", "--allow-empty", "-m", "Later");
  git("push", "--quiet", "origin", "HEAD:next");
  const later = git("rev-parse", "HEAD");
  linuxSays(later, "error", "No result: it was stopped");
  refuses(/next is red at/, "merge", "9");
  linuxSays(later, "success", "Passed the quick check: 12 tests, 0 skipped. No permission to merge");
  refuses(/next is red at/, "merge", "9");
  refuses(/only takes --repairs/, "merge", "9", "--repairs", " ");
  refuses(/only takes --repairs/, "merge", "9", "--force", "x");
  // One that was made before the failure cannot say that it is gone.
  linuxSays(later, "failure", "Failed: Web");
  refuses(/does not contain \w{7}, where next is red/, "merge", "9", "--repairs", "#1 waits for the page");
  assert(!isMerged() && !hub().said);
  change(now => now.statuses = now.statuses.filter(one => one.sha !== later));
  works("merge", "9", "--repairs", "#1 waits for the page");
  assert(isMerged());
  assert.match(hub().said[0], /^next was red at \w{7}: Red, and real: Browser: test:host\. This merges all the same, .*: #1 waits for the page$/);
});

test("merge goes on if next is red only by chance, or if what repaired it is the last there", () => {
  const first = git("rev-parse", "origin/next"), sha = train();
  for (const name of [here, other]) passedOn(name, sha);
  linuxSays(first, "failure", "Red, and real: Web");
  // As GitHub merges the repair, whose own check then begins.
  git("checkout", "--quiet", "--detach", first);
  git("merge", "--quiet", "--no-ff", "-m", "Merge the repair", sha);
  git("push", "--quiet", "origin", "HEAD:next");
  const repaired = git("rev-parse", "HEAD");
  linuxSays(repaired, "pending", "The check runs, or waits in the lane.");
  works("merge", "9");
  change(now => now.pulls.find(one => one.number === 9).state = "OPEN");
  // With something else in between, the merge has files that nobody checked together.
  git("checkout", "--quiet", "--detach", first);
  write(join(repo, "c.txt"), "c\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "Between");
  git("merge", "--quiet", "--no-ff", "-m", "Merge the repair", sha);
  git("push", "--quiet", "--force", "origin", "HEAD:next");
  refuses(/next is red at/, "merge", "9");
  git("push", "--quiet", "--force", "origin", `${repaired}:next`);
  works("merge", "9");
  change(now => now.pulls.find(one => one.number === 9).state = "OPEN");
  change(now => now.statuses = now.statuses.filter(one => !one.context.startsWith("join/Linux")));
  refuses(/next is red at/, "merge", "9");
  for (const name of [here, other]) passedOn(name, sha);
  linuxSays(repaired, "failure", "Red by chance only: 1 test passed in all tries");
  works("merge", "9");
});

test("merge only takes a joint pull request into next", () => {
  const sha = train();
  for (const name of ["Mac", "Linux"]) passedOn(name, sha);
  change(now => now.pulls.find(one => one.number === 9).baseRefName = "main");
  refuses(/only merges train/, "merge", "9");
  refuses(/only merges train/, "merge", "1");
  assert(!isMerged());
});

/** A test that failed and then passed each time, as check.mjs writes it down. */
const ONCE = (commit = "HERE", more = {}) => ({ commit, file: "web/tests/browser/settings.spec.ts", name: "a tap", project: "phone", step: "Browser: test:browser", part: "web/tests/browser/settings.spec.ts", is: "chance", tries: { of: 6, passed: 6 }, load: { then: 31, again: 9 }, first: "Error: it broke", said: "Error: it broke\nand more", ...more });
const HELD = (commit, more) => ONCE(commit, { file: "journeys/go-back.rs", name: "goes back", project: undefined, is: "held", why: "it is a safety test", ...more });
const FAILED_ONCE = `
== Web: node web/scripts/check.mjs
pass 12
fail 1

FAIL   10.0 s  Web

== Contracts: uv run
Ran 7 tests in 1.0s

OK
pass   11.0 s  Contracts

The verdict: passed, with 1 test that failed once
Failed once. Each gets an issue before join.mjs merges:
  web/tests/browser/settings.spec.ts › a tap (phone)

What ran: ${RUNS[here]}, 10.0 s:
once      10.0 s  Web
pass      11.0 s  Contracts
`;
const knownIn = (sha, name) => JSON.parse(logOf(sha, ".known.json", name));

test("a check with a test that failed once never says that it only passed", () => {
  const sha = train();
  checkSays(FAILED_ONCE, 0, PUTS_DOWN({ again: [ONCE()] }));
  const out = works("check", "one");
  assert(out.includes(`**${here}, ${RUNS[here]}, at ${sha.slice(0, 7)}: passed, with 1 test that failed once.** 19 passed, 0 failed, 1 failed once, 0 skipped.\n\n~~~~~\nThe verdict: passed, with 1 test`), out);
  assert.deepEqual([hub().statuses[0].state, hub().statuses[0].description], ["success", "Passed, with 1 test that failed once. 19 passed, 0 failed, 1 failed once, 0 skipped"]);
  // Where nothing says which test it was, it is no pass.
  checkSays(FAILED_ONCE);
  assert.equal(run("check", "one", "--whole").code, 1);
  assert.equal(hub().statuses[0].state, "failure");
});

test("a test may fail by chance once in a joint change, and what failed before is never lost", () => {
  const sha = train();
  checkSays(FAILED, 1, PUTS_DOWN({ failed: { "journeys/go-back.rs": ["goes back"] }, again: [ONCE(), HELD(), HELD("HERE", { name: "is wrong", is: "real" })] }));
  run("check", "one");
  assert.deepEqual(knownIn(sha), { open: [], seen: [] });
  const next = repair();
  checkSays(PASSED);
  const out = works("check", "one");
  assert.deepEqual(knownIn(next).seen, ["web/tests/browser/settings.spec.ts › a tap", "journeys/go-back.rs › goes back"]);
  assert.match(out, new RegExp(`Failed in an earlier check of this joint change, and not in this one:\n- web/tests/browser/settings\\.spec\\.ts › a tap, at ${sha.slice(0, 7)}\n- journeys/go-back\\.rs › goes back, at ${sha.slice(0, 7)}, red because it is a safety test\n- journeys/go-back\\.rs › is wrong`));
  // Also with everything anew, and two checks later.
  works("check", "one", "--whole");
  assert.equal(knownIn(repair() && (works("check", "one"), atOrigin("train/one"))).seen.length, 2);
});

const linuxOnly = { skip: here === "Mac" && "Only Linux shares the whole" };
/** A half that began again, and that something may have cut: its status is new, and names what it had said before. */
const beginsAgain = (sha, runs, state = "pending") => change((now) => {
  const context = `join/Linux: ${runs}`, before = now.statuses.find(one => one.sha === sha && one.context === context);
  now.statuses.unshift({ sha, context, state, description: "It runs", target_url: before?.target_url });
});
const TAP = "web/tests/browser/settings.spec.ts › a tap";

test("what failed by chance in the whole is known while halves of the same commit run, and after they were cut", linuxOnly, () => {
  const sha = train();
  passedOn("Linux", sha, RUNS.Linux, { failed: { "Rust: the tests": [] }, again: [ONCE(sha)] });
  says(sha, `join/Linux: ${RUNS.Linux}`, "failure");
  for (const runs of [REST, PAGES]) beginsAgain(sha, runs);
  assert.match(works("chance", sha), /a tap: https/);
  checkSays(PASSED.replace(RUNS.Linux, PAGES), 0, PUTS_DOWN({ what: PAGES, elsewhere: [] }));
  works("check", "one", "--half", "pages");
  assert.deepEqual(knownIn(sha).seen, [TAP]);
  // Once a half has its result, the whole before it no longer counts, and still says what failed. This half did not know it.
  halfOn(sha, PAGES);
  const next = repair();
  works("check", "one", "--half", "pages");
  assert.deepEqual(knownIn(next).seen, [TAP]);
});

test("what failed by chance in either half stays known, and gets its issue before a merge", linuxOnly, () => {
  for (const [rest, pages] of [[{ again: [] }, { again: [ONCE("HERE")] }], [{ again: [ONCE("HERE")] }, { again: [] }], [{ again: [], seen: [ONCE("HERE")] }, {}], [{}, { again: [], seen: [ONCE("HERE")] }]]) {
    const sha = train(), at = its => JSON.parse(JSON.stringify(its).replaceAll("HERE", sha));
    passedOn("Mac", sha);
    halfOn(sha, REST, at(rest));
    halfOn(sha, PAGES, at(pages));
    const issues = hub().issues.length;
    assert.match(works("merge", "9"), /a tap: https/);
    assert.equal(hub().issues.length, issues + 1);
    if (!rest.seen && !pages.seen) assert.match(works("chance", sha), /a tap: https/);
    // Another check of what comes after it knows that too.
    change(now => now.pulls.find(one => one.number === 9).state = "OPEN");
    works("check", "one", "--whole");
    assert.deepEqual(knownIn(sha).seen, [TAP]);
    git("push", "--quiet", "origin", ":train/one");
    change(now => Object.assign(now, { pulls: [], statuses: [], issues: [] }));
    execFileSync("git", ["worktree", "remove", "--force", join(home, ".cache/orchard/join/one")], { cwd: repo });
  }
});

test("an old half that begins again and is cut hides nothing that the whole found after it", linuxOnly, () => {
  const sha = train();
  halfOn(sha, REST);
  passedOn("Linux", sha, RUNS.Linux, { passed: { [sha]: ["Web", "Web: the real Host", "Contracts"] }, failed: { "Rust: the tests": ["breaks"] } });
  says(sha, `join/Linux: ${RUNS.Linux}`, "failure");
  for (const state of ["pending", "error"]) {
    beginsAgain(sha, REST, state);
    assert.equal(JSON.parse(works("halves", sha)).state, state);
    works("check", "one");
    const { passed, failed } = JSON.parse(logOf(sha, ".before.json"));
    assert.deepEqual([passed[sha], failed], [["Web", "Web: the real Host", "Contracts"], { "Rust: the tests": ["breaks"] }], state);
    // As if that check had not been.
    change(now => now.statuses.shift());
  }
  // GitHub got the word of an old half late.
  beginsAgain(sha, REST, "success");
  assert.equal(JSON.parse(works("halves", sha)).state, "failure");
  passedOn("Linux", sha);
  beginsAgain(sha, REST, "success");
  assert.deepEqual(JSON.parse(works("halves", sha)), { state: "success", says: "5 passed" });
});

test("a half takes no step from an earlier commit where it did not run, and neither does a merge of halves", linuxOnly, () => {
  const first = train();
  halfOn(first, REST);
  halfOn(first, PAGES, { passed: { [first]: ["Web"] }, failed: { "Web: the real Host": [] } });
  says(first, `join/Linux: ${PAGES}`, "failure");
  const sha = repair(), its = { what: PAGES, passed: { [first]: ["Web: the real Host"], HERE: ["Web"] }, elsewhere: ["Rust: the tests", "Contracts"] };
  passedOn("Mac", sha);
  checkSays(PASSED.replace(RUNS.Linux, PAGES), 0, PUTS_DOWN(its));
  assert.equal(run("check", "one", "--half", "pages").code, 1);
  halfOn(sha, REST);
  halfOn(sha, PAGES, { passed: { [first]: ["Web: the real Host"], [sha]: ["Web"] } });
  refuses(/"Web: the real Host" passed at .*, but no result there says that it ran/, "merge", "9");
  // From the other half it is as good as from its own.
  halfOn(sha, PAGES, { passed: { [first]: ["Web"], [sha]: ["Web: the real Host"] } });
  halfOn(sha, REST, { passed: { [first]: ["Contracts"], [sha]: ["Rust: the tests"] } });
  works("merge", "9");
});

test("a half that ends without a result says so, and still names what it had said before", linuxOnly, () => {
  const sha = train();
  halfOn(sha, PAGES);
  const before = hub().statuses[0].target_url;
  checkSays(PASSED, 0, `${PUTS_DOWN()}
touch new-file`);
  assert.notEqual(run("check", "one", "--half", "pages").code, 0);
  const { context, state, target_url } = hub().statuses[0];
  assert.deepEqual([context, state, target_url], [`join/Linux: ${PAGES}`, "error", before]);
});

test("a joint commit that passed in two halves is good as next before GitHub has looked at it again", () => {
  const first = git("rev-parse", "origin/next"), sha = train();
  passedOn("Mac", sha);
  for (const runs of [REST, PAGES]) halfOn(sha, runs);
  linuxSays(first, "failure", "Red, and real: Web");
  git("checkout", "--quiet", "--detach", first);
  git("merge", "--quiet", "--no-ff", "-m", "Merge the repair", sha);
  git("push", "--quiet", "origin", "HEAD:next");
  linuxSays(git("rev-parse", "HEAD"), "pending", "The check runs, or waits in the lane.");
  works("merge", "9");
});

test("a check knows the tests with an open issue, and without an answer no test may fail by chance", () => {
  const sha = train();
  const about = (key, until) => `Text\n\n<!-- chance ${JSON.stringify({ key, commits: ["1"], until })} -->`;
  change(now => now.issues.push({ number: 5, state: "open", labels: ["chance"], body: about("a › b", "2026-01-01T00:00:00Z"), html_url: "x" }, { number: 6, state: "closed", labels: ["chance"], body: about("a › c", "2026-01-01T00:00:00Z"), html_url: "x" }));
  assert.match(works("check", "one"), /nobody repaired it in time:\n- #5 a › b, since 2026-01-01/);
  assert.deepEqual(knownIn(sha).open, [{ key: "a › b", number: 5 }]);
  change(now => now.issues[0].body = "Somebody took the end away");
  assert.match(works("check", "one", "--whole"), /Nobody could read which tests have failed by chance/);
  assert.doesNotMatch(readFileSync(join(root, "asked"), "utf8"), /--known/);
  change(now => now.isIssuesGone = true);
  works("check", "one", "--whole");
  assert.doesNotMatch(readFileSync(join(root, "asked"), "utf8"), /--known/);
});

test("merge first opens the issue of each test that failed once, and says so at the pull request", () => {
  const sha = train();
  passedOn(here, sha, RUNS[here], { again: [ONCE(sha)], seen: [HELD("1".repeat(40), { said: "Error" }), HELD(sha, { name: "is wrong", is: "real" })] });
  passedOn(other, sha);
  change(now => now.isIssuesGone = true);
  assert.equal(run("merge", "9").code, 1);
  assert(!isMerged(), "no issue, no merge");
  change(now => now.isIssuesGone = false);
  works("merge", "9");
  assert(isMerged());
  assert.deepEqual(hub().issues.map(one => one.title), ["Fails by chance: web/tests/browser/settings.spec.ts › a tap", "Fails by chance: journeys/go-back.rs › goes back"]);
  assert.equal(hub().said.length, 1);
  assert.match(hub().said[0], /^Passed, with 1 test that failed once\.[^]*a tap: https:\S+\/100\n {2}Error: it broke\n\nFailed in an earlier check, which stayed red, and not in the last one:\n\n- journeys[^]*\/101\n/);
});

test("merge takes no second failure by chance, also if another joint change brought the first one meanwhile", () => {
  const sha = train();
  passedOn(here, sha, RUNS[here], { again: [ONCE("1".repeat(40))] });
  works("chance", sha);
  assert.match(works("chance", sha), /a tap: https:\S+\/100$/m);
  assert.equal(hub().issues.length, 1);
  passedOn(here, sha, RUNS[here], { again: [ONCE(sha)] });
  passedOn(other, sha);
  refuses(/a tap failed by chance, and it did before, see #100/, "merge", "9");
  assert(!isMerged() && !hub().said);
  // Whoever puts the second one down in the issue has repaired nothing.
  const { issues } = hub();
  works("chance", sha);
  assert.match(hub().issues[0].body, /at 2 commits/);
  refuses(/it did before, see #100/, "merge", "9");
  assert(!isMerged());
  change(now => now.issues = issues);
  change(now => now.issues[0].state = "closed");
  works("merge", "9");
  assert.deepEqual([hub().issues.length, hub().issues[0].state, hub().issues[0].comments.length], [1, "open", 1]);
});

test("merge takes no test that failed once on each computer", () => {
  const sha = train();
  passedOn(here, sha, RUNS[here], { again: [ONCE(sha)] });
  passedOn(other, sha, RUNS[other], { again: [ONCE(sha, { project: "desktop" })] });
  refuses(/a tap failed once on Mac and once on Linux, so not once/, "merge", "9");
  assert(!isMerged() && hub().issues.length === 0);
  passedOn(other, sha, RUNS[other], { again: [ONCE(sha, { name: "another" })] });
  works("merge", "9");
});

test("a joint change under a new name knows what failed by chance under the old one", () => {
  const sha = train();
  passedOn(here, sha, RUNS[here], { again: [ONCE(sha), HELD(sha, { name: "is wrong", is: "real" })] });
  pull(3, "c.txt", "c\n");
  assert.doesNotMatch(works("make", "other", "3"), /another joint change/);
  assert.equal(hub().issues.length, 0, "it has none of the same pull requests");
  const { pulls } = hub(), joint = pulls.find(one => one.number === 9);
  change(now => now.pulls = pulls.filter(one => one !== joint && one.number !== 9));
  assert.match(works("make", "two", "2"), /^Failed by chance in another joint change of these: \S+ › a tap: https:\S+\/100$/m);
  works("check", "two");
  assert.deepEqual(knownIn(atOrigin("train/two"), "two").open, [{ key: "web/tests/browser/settings.spec.ts › a tap", number: 100 }]);
  // Also if somebody took the branch away, because its pull request still has the commit.
  change(now => Object.assign(now, { issues: [], pulls }));
  git("push", "--quiet", "origin", `${sha}:refs/keep/one`, ":refs/heads/train/one");
  assert.match(works("make", "three", "1"), /a tap: https/);
  // And if the new one has the old name.
  change(now => now.issues = []);
  git("worktree", "remove", "--force", join(home, ".cache/orchard/join/one"));
  assert.match(works("make", "one", "1"), /a tap: https/);
  change(now => Object.assign(now, { issues: [], isIssuesGone: true }));
  assert.equal(run("make", "four", "1").code, 1);
  assert(!existsSync(join(home, ".cache/orchard/join/four")), "nobody could put it down, so nothing was made");
});

test("merge takes no test that failed once in each of two joint changes with the same pull request", () => {
  const sha = train();
  works("make", "two", "2");
  const second = atOrigin("train/two");
  change(now => now.pulls.push({ number: 10, title: "Joint", headRefName: "train/two", headRefOid: second, baseRefName: "next", isDraft: false, state: "OPEN" }));
  passedOn(here, sha, RUNS[here], { again: [ONCE(sha)] });
  passedOn(here, second, RUNS[here], { again: [ONCE(second)] });
  passedOn(other, second);
  refuses(/a tap failed by chance, and it did before, see #100/, "merge", "10");
  assert.equal(hub().pulls.find(one => one.number === 10).state, "OPEN");
});

test("what GitHub's check of next left there gets its issue too", () => {
  const sha = git("rev-parse", "origin/next");
  assert.match(works("chance", "next"), /No test failed by chance/);
  change(now => now.checks.push({ sha, name: "Failed by chance", output: { text: `What it reads:\n\n<!-- again ${JSON.stringify([HELD(sha)])} -->` } }));
  assert.match(works("chance", "next"), /goes back: https:\S+\/100/);
  refuses(/whole ID/, "chance", "abc");
});
