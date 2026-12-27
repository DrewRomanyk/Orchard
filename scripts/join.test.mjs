// node --test scripts/join.test.mjs
// What join.mjs does with a repository of its own, and stand-ins for GitHub, the lock and the checks. On Linux the lane is the real one.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
  const value = (flag) => args[args.indexOf(flag) + 1];
  const fields = Object.fromEntries(args.flatMap((one, at) => args[at - 1] === "-f" ? [[one.slice(0, one.indexOf("=")), one.slice(one.indexOf("=") + 1)]] : []));
  const answer = (what) => console.log(typeof what === "string" ? what : JSON.stringify(what));
  const [group, what] = args;
  const [, comment] = /\/comments\/(\d+)$/.exec(what) ?? [];
  const [, check] = /\/check-runs\/(\d+)$/.exec(what) ?? [];
  if (comment) answer(now.comments[comment]);
  else if (check) answer(now.checks[check]);
  else if (what.endsWith("/check-runs")) {
    now.checks.push({ sha: fields.head_sha, name: fields.name, conclusion: fields.conclusion, output: { title: fields["output[title]"], text: fields["output[text]"] } });
    answer({ id: now.checks.length - 1 });
  }
  else if (group === "api") {
    const [, sha, kind] = /(\w{40})\/?(\w*)/.exec(what);
    if (what.includes("/statuses/")) now.statuses.unshift({ sha, ...fields });
    else if (kind === "status") answer({ statuses: now.statuses.filter(one => one.sha === sha) });
    else if (fields.body) {
      now.comments.push({ sha, body: fields.body });
      answer({ html_url: `https://example.test/commit/${sha}#commitcomment-${now.comments.length - 1}` });
    } else answer(now.comments.filter(one => one.sha === sha));
  } else if (what === "list") {
    answer(now.pulls.filter(one => one.state === "OPEN" && (!args.includes("--head") || one.headRefName === value("--head"))));
  } else if (what === "view") answer(now.pulls.find(one => one.number === Number(args[2])));
  else if (what === "merge") {
    const one = now.pulls.find(one => one.number === Number(args[2]));
    if (value("--match-head-commit") !== one.headRefOid) process.exit(1);
    one.state = "MERGED";
  } else {
    now.text = fs.readFileSync(0, "utf8");
    answer("https://example.test/pull");
  }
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
const logOf = (sha, more) => {
  const folder = join(home, ".cache/orchard/join");
  const its = readdirSync(folder).filter(name => name.startsWith(`one-${sha.slice(0, 7)}-`) && name.endsWith(`.log${more}`));
  return readFileSync(join(folder, its.at(-1)), "utf8");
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
  for (const name of ["join.mjs", "lane.mjs", "what-ran.mjs"]) copyFileSync(fileURLToPath(new URL(name, import.meta.url)), join(repo, "scripts", name));
  git("add", ".");
  git("commit", "--quiet", "-m", "Begin");
  git("push", "--quiet", "origin", "next");
  git("fetch", "--quiet", "origin");

  write(join(root, "hub.json"), JSON.stringify({ pulls: [], statuses: [], comments: [], checks: [] }));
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
  assert.deepEqual(resultOf(0), { what: RUNS[here], commit: sha, passed: { [sha]: ["Web", "journeys/taps.rs"] }, failed: {}, notRun: [] });
  assert.match(readFileSync(join(root, "asked"), "utf8"), here === "Mac" ? /--mac --write/ : /--browser --joint --write/);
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

test("merge only takes a joint pull request into next", () => {
  const sha = train();
  for (const name of ["Mac", "Linux"]) passedOn(name, sha);
  change(now => now.pulls.find(one => one.number === 9).baseRefName = "main");
  refuses(/only merges train/, "merge", "9");
  refuses(/only merges train/, "merge", "1");
  assert(!isMerged());
});
