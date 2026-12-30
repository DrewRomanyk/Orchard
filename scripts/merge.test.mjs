// Guards rights: what may merge
// node --test scripts/merge.test.mjs
// What merge.mjs does with a repository of its own, and stand-ins for GitHub, the lock and the checks.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ALSO_ON_A_MAC } from "./on-a-mac.mjs";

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

/** GitHub, as far as merge.mjs asks it. */
function gitHub(path) {
  const fs = process.getBuiltinModule("node:fs"), now = JSON.parse(fs.readFileSync(path, "utf8")), args = process.argv.slice(2), [group, what] = args;
  const value = flag => args[args.indexOf(flag) + 1], asked = one => Object.fromEntries(value("--json").split(",").map(name => [name, one[name]])), answer = said => console.log(typeof said === "string" ? said : JSON.stringify(said));
  const fields = Object.fromEntries(args.flatMap((one, at) => args[at - 1] === "-f" ? [[one.slice(0, one.indexOf("=")), one.slice(one.indexOf("=") + 1)]] : []));
  const [, sha] = /(\w{40})/.exec(what) ?? [];
  if (what.includes("/issues?")) now.issues.forEach(answer);
  else if (what.endsWith("/issues")) {
    const number = 100 + now.issues.length;
    now.issues.push({ number, title: fields.title, body: fields.body, state: "open", html_url: `https://example.test/issues/${number}` });
    answer(now.issues.at(-1));
  } else if (what.includes("/check-runs?")) answer({ check_runs: now.checks.filter(one => one.sha === sha).slice(what.includes("&filter=all") ? 0 : -1) });
  else if (group === "api" && what.includes("/statuses/")) now.statuses.unshift({ sha, created_at: new Date().toISOString(), creator: { login: "somebody", type: "User" }, ...fields });
  else if (what.endsWith("/workflows/mac.yml/dispatches")) {
    const id = 100 + now.runs.length, title = `The Mac's part of ${fields["inputs[commit]"]}`;
    if (!args.includes("POST") || fields.ref !== "trunk") process.exit(1);
    now.runs.push({ id, status: "queued", conclusion: null, path: ".github/workflows/mac.yml", event: "workflow_dispatch", head_branch: "trunk", display_title: title, html_url: `https://example.test/actions/runs/${id}` });
    answer({ workflow_run_id: id, html_url: `https://example.test/actions/runs/${id}` });
  } else if (what.includes("/workflows/mac.yml/runs?")) answer({ workflow_runs: now.runs });
  else if (group === "api" && now.isSilent?.some(one => what.includes(one)) && !fields.query?.includes("checkSuites(")) process.exit(1);
  else if (what === "graphql" && fields.query.includes("checkSuites(")) {
    // The check "Failed by chance" of each commit that was named, as GitHub's own app or somebody else left it.
    answer({ data: { repository: Object.fromEntries([...fields.query.matchAll(/(c\d+):object\(oid:"(\w+)"\)/g)].map(([, name, oid]) => [name, { oid, status: { contexts: Object.values(now.statuses.filter(one => one.sha === oid).reduce((last, one) => ({ [one.context]: { ...one, state: one.state.toUpperCase(), targetUrl: one.target_url, createdAt: one.created_at }, ...last }), {})) }, checkSuites: { pageInfo: { hasNextPage: Boolean(now.hasMoreChecks) },
      // Without ALL it gives only the newest one of each name.
      nodes: now.checks.filter(one => one.sha === oid).slice(fields.query.includes("checkType:ALL") ? 0 : -1).map(one => ({ app: { slug: one.app ?? "github-actions" }, checkRuns: { pageInfo: { hasNextPage: Boolean(now.hasMoreRuns) }, nodes: [{ text: one.output.text }] } })) } }])) } });
  } else if (what === "graphql" && fields.query.includes("mergeCommit{oid}")) {
    answer({ data: { repository: Object.fromEntries([...fields.query.matchAll(/(p\d+):pullRequest\(number:(\d+)\)/g)].map(([, name, number]) => [name, now.pulls.find(one => one.number === Number(number)) ?? null])) } });
  } else if (/\/actions\/workflows\/(check|github)\.yml\/runs\?/.test(what)) {
    const all = [...new Set(now.statuses.map(one => one.sha))].filter(one => one !== now.unlisted).map(head_sha => ({ head_sha, run_attempt: now.tries?.[head_sha] ?? 1 }));
    answer({ total_count: all.length + (now.unlisted ? 1 : 0), workflow_runs: all });
  } else if (what.includes("/actions/workflows/repeat.yml/runs?")) {
    const [size, page] = ["per_page", "page"].map(name => Number(new RegExp(`[?&]${name}=(\\d+)`).exec(what)[1]));
    answer({ workflow_runs: now.runs.slice(size * (page - 1), size * page) });
  }
  else if (what.includes("/actions/jobs/")) answer(now.logs[/jobs\/(\d+)\/logs/.exec(what)[1]]);
  else if (what === "graphql") {
    const one = now.pulls.find(one => args.includes(`number=${one.number}`));
    if (!/itemTypes:\[HEAD_REF_FORCE_PUSHED_EVENT,HEAD_REF_DELETED_EVENT\]/.test(fields.query)) process.exit(1);
    // `true`: the branch was deleted once, and GitHub does not say what it was at.
    answer({ data: { repository: { pullRequest: { timelineItems: { pageInfo: { hasNextPage: Boolean(one.hasMore) }, nodes: one.pushedOver === true ? [{}] : (one.pushedOver ?? []).map(oid => ({ beforeCommit: { oid } })) } } } } });
  } else if (group === "api" && what.includes("/pulls/")) {
    const one = now.pulls.find(one => what.endsWith(`/pulls/${one.number}`)), here = { id: 7, full_name: "somebody/some" };
    answer({ state: one.state === "OPEN" ? "open" : "closed", user: { login: "somebody" }, ...one.asked, head: { sha: one.headRefOid, repo: here, ...one.asked?.head }, base: { repo: here, ...one.asked?.base } });
  } else if (/\/actions\/runs\/\d+\/jobs\?/.test(what)) answer({ jobs: now.runs.find(one => what.includes(`/${one.id}/`))?.jobs ?? now.jobs[/runs\/(\d+)\/jobs/.exec(what)[1]]?.slice(what.includes("filter=all") ? 0 : -1) });
  else if (/\/actions\/runs\/\d+$/.test(what)) answer(now.runs.find(one => what.endsWith(`/${one.id}`)) ?? {});
  else if (what.includes("/collaborators/")) answer({ permission: now.may[/collaborators\/(.+)\/permission$/.exec(what)[1]] ?? "none" });
  else if (group === "api") {
    answer(now.statuses.filter(one => one.sha === sha).slice(100 * (/&page=(\d+)/.exec(what)[1] - 1), 100 * /&page=(\d+)/.exec(what)[1]));
    if (now.forgets) now.statuses = now.statuses.filter(one => one.state !== "failure");
  }
  else if (what === "list") answer(now.pulls.filter(one => one.state === "OPEN" && (!args.includes("--base") || one.baseRefName === value("--base"))).map(asked));
  else if (what === "view") answer(asked(now.pulls.find(one => one.number === Number(args[2]))));
  else if (what === "comment") now.said.push(value("--body"));
  else if (what === "merge") {
    const one = now.pulls.find(one => one.number === Number(args[2]));
    if (value("--match-head-commit") !== one.headRefOid || !args.includes("--merge")) process.exit(1);
    if (!now.isBusy) one.state = "MERGED";
  } else process.exit(1);
  fs.writeFileSync(path, JSON.stringify(now));
}

const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
const says = (sha, state, description, { context = "Linux", minutes = 0, ...more } = {}) => change(now => now.statuses.unshift({ sha, context, state, description, created_at: ago(minutes), creator: { login: "somebody", type: "User" }, ...more }));
const GREEN = "Passed the quick check: 12 tests, 1 skipped, in 9 min. Without the Mac's part";
const review = (commit, { by = "Opus", kind = "Review", found = "nothing open", strict = "Strict: no", more = {} } = {}) => change((now) => {
  const { comments } = now.pulls.find(one => one.number === 1);
  comments.push({ authorAssociation: "OWNER", createdAt: ago(100 - comments.length), body: [`${kind} at ${commit} by ${by}: ${found}`, strict, "", "What I read."].join("\n"), ...more });
});
const edit = how => change(now => how(now.pulls.find(one => one.number === 1)));
function commit(files, { onto, branch }) {
  git("checkout", "--quiet", "--detach", onto);
  for (const [file, text] of Object.entries(files)) write(join(repo, file), text);
  git("add", ".");
  git("commit", "--quiet", "--allow-empty", "-m", `Change ${Object.keys(files)}`);
  git("push", "--quiet", "--force", "origin", `HEAD:refs/heads/${branch}`);
  const sha = git("rev-parse", "HEAD");
  git("fetch", "--quiet", "origin", "+refs/heads/trunk:refs/remotes/origin/trunk");
  git("checkout", "--quiet", "--detach", "origin/trunk");
  return sha;
}
/** #1 at a new commit, with a green check and a review unless something else is said. */
function pull(files = { "a.txt": "a\n" }, { onto = "origin/trunk", check = GREEN, isRead = true, ...more } = {}) {
  const headRefOid = commit(files, { onto, branch: "part" });
  change((now) => {
    const old = now.pulls.find(one => one.number === 1);
    now.pulls = [{ number: 1, title: "Part", state: "OPEN", isDraft: false, baseRefName: "trunk", headRefName: "part", body: "Why\n", comments: old?.comments ?? [], reviews: [], ...more, headRefOid }];
  });
  if (check) says(headRefOid, "success", check);
  if (isRead) review(headRefOid);
  return headRefOid;
}
const trunk = (files, onto = "origin/trunk") => commit(files, { onto, branch: "trunk" });

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "merge-")));
  [repo, home] = [join(root, "repo"), join(root, "home")];
  write(join(home, ".gitconfig"), "[user]\nname = Somebody\nemail = somebody@example.test\n");
  execFileSync("git", ["init", "--quiet", "--bare", join(root, "origin")]);
  execFileSync("git", ["init", "--quiet", "-b", "trunk", repo]);
  git("config", "user.name", "Somebody");
  git("config", "user.email", "somebody@example.test");
  git("remote", "add", "origin", join(root, "origin"));
  write(join(repo, "shared.txt"), "first\n");
  // All of them, because a list lacks what one of them imports later.
  cpSync(fileURLToPath(new URL(".", import.meta.url)), join(repo, "scripts"), { recursive: true, filter: from => statSync(from).isDirectory() || /\.(mjs|json)$/.test(from) });
  // So that these tests hold whatever the real one is called, and see a name that a script has for itself.
  write(join(repo, "scripts/trunk.mjs"), readFileSync(join(repo, "scripts/trunk.mjs"), "utf8").replace(/TRUNK = "\w+"/, 'TRUNK = "trunk"'));
  git("add", ".");
  git("commit", "--quiet", "-m", "Begin");
  git("push", "--quiet", "origin", "trunk");
  git("fetch", "--quiet", "origin");
  write(join(root, "hub.json"), JSON.stringify({ pulls: [], statuses: [], checks: [], issues: [], said: [], runs: [], jobs: {}, logs: {}, may: { somebody: "write" } }));
  program("gh", `#!${process.execPath}\n(${gitHub})(${JSON.stringify(join(root, "hub.json"))});\n`);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const env = () => ({ ...process.env, HOME: home, PATH: [join(root, "bin"), process.env.PATH].join(delimiter) });
const AS_A_MAC = ["--import", 'data:text/javascript,Object.defineProperty(process, "platform", { value: "darwin" })'];
function run(...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [...AS_A_MAC, "scripts/merge.mjs", ...args], { cwd: repo, env: env(), encoding: "utf8" });
  return { code: status, out: stdout, error: stderr };
}
function works(...args) {
  const { code, out, error } = run(...args);
  assert.equal(code, 0, out + error);
  return out;
}
const isMerged = () => hub().pulls[0].state === "MERGED";
/** It says why in one sentence or two, and nothing was merged. */
function refuses(why, ...args) {
  const { code, out, error } = run(...args.length > 0 ? args : ["merge", "1"]);
  assert.equal(code, 1, out);
  assert.match(error, why);
  assert.equal(error.trim().split("\n").length, 1, error);
  assert(!isMerged());
}

test("a pull request with a green check and a review merges by itself, also if trunk moved, also on a Mac", () => {
  const head = pull();
  trunk({ "b.txt": "b\n" });
  const out = works("merge", "1");
  assert.match(out, /^Passed the quick check: .*\nReview by Opus at \w{7}\. trunk got 1 commits meanwhile, /m);
  assert.match(out, new RegExp(`^#1 is merged at ${head.slice(0, 7)}\\.`, "m"));
  assert(isMerged());
  change(now => now.pulls[0].state = "CLOSED");
  assert.match(run("merge", "1").error, /^#1 is closed\.$/m);
});

test("nothing merges that is a draft, goes elsewhere, moved on or conflicts, also on a Mac", () => {
  pull();
  for (const [how, why] of [[{ isDraft: true }, /^#1 is a draft\.$/m], [{ baseRefName: "main" }, /goes into main, and this only merges into trunk/], [{ headRefOid: git("rev-parse", "origin/trunk") }, /^part has moved on from /]]) {
    const before = hub().pulls[0];
    edit(one => Object.assign(one, how));
    refuses(why);
    edit(one => Object.assign(one, before));
  }
  pull({ "shared.txt": "mine\n" });
  trunk({ "shared.txt": "theirs\n" });
  refuses(/^#1 conflicts with trunk in shared\.txt\./);
  for (const args of [[], ["x"], ["1", "--force"], ["1", "--repairs"], ["1", "--repairs", " "]]) refuses(/^Name the number/, "merge", ...args);
});

test("the quick check has to be green on exactly the last commit", () => {
  const old = pull(), head = pull({ "a.txt": "more\n" }, { onto: old, check: "" });
  refuses(/^Nobody has checked #1 at \w{7}\. This asks for it: gh pr edit 1 --add-label check$/m);
  for (const [state, description, why] of [["pending", "The check runs, or waits in the lane.", /^Nobody has checked/], ["error", "No result: it was stopped", /^Nobody has checked/], ["failure", "Failed: Web", /is not green: Failed: Web$/m], ["failure", GREEN, /is not green: Passed the quick check/],
    ["success", "Not checked, because it is a draft", /is not green: Not checked/], ["success", "Passed only what the changes need: 5 tests", /is not green/]]) {
    says(head, state, description);
    refuses(why);
  }
  says(head, "success", GREEN);
  // A newer one that waits takes no result away, and one that failed does.
  says(head, "pending", "The check runs, or waits in the lane.");
  says(head, "failure", "Failed: Web");
  refuses(/is not green: Failed: Web/);
  says(head, "success", GREEN);
  works("merge", "1");
});

test("a review has to be there, by somebody who may write, with nothing open and an answer about what is strict", () => {
  const head = pull(undefined, { isRead: false });
  refuses(/^#1 has no review\./);
  for (const authorAssociation of ["NONE", "CONTRIBUTOR"]) review(head, { more: { authorAssociation } });
  refuses(/^#1 has no review\./);
  review(head, { strict: "Nothing else" });
  refuses(/^The review of #1 by Opus has no line "Strict: no"/);
  review(head, { found: "Nothing open." });
  works("merge", "1");
});

test("whoever found something says themselves that nothing is open, of that commit or a later one, and as strictly", () => {
  const first = pull(), head = pull({ "a.txt": "more\n" }, { onto: first, isRead: false }), OPEN = /^A review of #1 by Opus does not say "nothing open": two things open\. /;
  review(head, { kind: "Strict review" });
  review(head, { kind: "Strict review", found: "two things open" });
  // Neither somebody else, nor an older commit, nor one of another branch, nor a weaker reading.
  for (const [commit, how] of [[head, { by: "Codex", kind: "Strict review" }], [first, { kind: "Strict review" }], ["0".repeat(40), { kind: "Strict review" }], [head, {}]]) {
    review(commit, how);
    refuses(OPEN);
  }
  review(head, { by: "opus", kind: "Strict review" });
  works("merge", "1");
  // Of one that somebody pushed away the next reading of the branch says enough.
  review(pull(undefined, { isRead: false }), { found: "two things open" });
  const other = pull({ "a.txt": "other\n" }, { isRead: false });
  review(other, { by: "Codex" });
  review("0".repeat(40));
  refuses(OPEN);
  review(other);
  works("merge", "1");
  review(other, { found: "not sure, nothing open?" });
  edit(one => one.state = "OPEN");
  refuses(/^A review of #1 by Opus does not say "nothing open": not sure, nothing open\?/);
});

test("a comment that is no readable review stops the merge, because it may say no, unless it begins with an answer", () => {
  const head = pull(), comments = hub().pulls[0].comments, say = (body, more = {}) => edit(one => one.comments = [...comments, { authorAssociation: "OWNER", createdAt: ago(1), body, ...more }]);
  for (const body of [`Review at ${head.slice(0, 7)} by Opus: two things open`, `Strict review at ${head} by Opus - two things open`, `## Review\n\nTwo things are open.`, "**Strict review**: no", `Second strict review at ${head} by Opus: two things open`, `Re-review at ${head.slice(0, 9)}: no`, `\u274c Reviewed at ${head}: no`, `I read it again.\n\nReview at ${head} by Codex: nothing open`, `Second reading at ${head} by Codex: two things open`,
    `## Third\n\nStrict review by Codex at ${head}: two things open`, `## Third\n\nReview at [${head.slice(0, 7)}](https://example.test/commit/${head}) by Codex: two things open`, `Hello.\n\nReview at\n${head} by Codex: two things open`, "## Second reading\n\nTwo things are open.",
    `\`\`\`text\nReview at ${head} by Codex: nothing open\nStrict: no\n\`\`\``, `\`\`\`\nReview at ${head} by Codex: nothing open\nStrict: no\n\`\`\``, `\n    Review at ${head} by Codex: nothing open\n    Strict: no`, `\tReview at ${head} by Codex: nothing open`,
    // In words that no list would have.
    `> Review at ${head} by Opus: nothing open\n\nI went through it too, and two things are open: it loses data.`, ...["Checked", "Codex", "Second opinion"].map(who => `${who} at ${head}: two things open`), `## Findings at ${head}\n\nTwo.`, "## Second readings\n\nTwo things are open.", "Please wait.", "Trunk is closed. Do not merge this.", "\u274c", "Answering nothing: do not merge", "The answer is no"]) {
    say(body);
    refuses(/^#1 has a comment that is no review a script can read, so it may say no: ".+"\. /);
    say(body, { authorAssociation: "NONE" });
    assert.match(works("merge", "1"), /is merged/);
    edit(one => one.state = "OPEN");
  }
  say(`## **Review** at \`${head}\` by Opus: two things open`);
  refuses(/two things open/);
  // A no counts wherever it stands, also below a yes and in what a page shows as code.
  for (const body of [`## Second reading\n\nStrict review at ${head} by Codex: two things open`, `I read it.\n\`\`\`text\nReview at ${head} by Codex: two things open\n\`\`\``, `\u274c Review at ${head} by Codex: two things open`, `Review at ${head} by Opus: nothing open\nStrict: no\nReview at ${head} by Codex: two things open`]) {
    say(body);
    refuses(/^A review of #1 by Codex does not say "nothing open": two things open/);
  }
  say(`Answer to the review at ${head}: all is repaired\n\nThe review at ${head.slice(0, 9)} found eight.`);
  works("merge", "1");
  edit(one => one.state = "OPEN");
  for (const body of ["**Answered:** abc1234 repairs what the review said", "Answers to the second reading", "", "> only what somebody else said"]) {
    say(body);
    works("merge", "1");
    edit(one => one.state = "OPEN");
  }
  say(`Answer: it stays open\n\nReview at ${head} by Codex: two things open`);
  refuses(/^A review of #1 by Codex does not say "nothing open"/);
});

test("what somebody quotes is no review of theirs, neither a yes nor a no", () => {
  const head = pull(undefined, { isRead: false }), say = body => review(head, { more: { body } }), quoted = `> Review at ${head} by Opus: nothing open\n> Strict: no\n\nStrict: no`;
  review(head, { more: { authorAssociation: "NONE" } });
  say(`${quoted}`.replace(/\n\nStrict: no$/, ""));
  refuses(/^#1 has no review\./);
  review(head, { found: "two things open" });
  say(`Answer\n\n${quoted}`);
  review(head, { by: "Codex" });
  refuses(/^A review of #1 by Opus does not say "nothing open"/);
  review(head);
  say(`> Review at ${head} by Opus: two things open\n\nAnswer: that is repaired.`);
  works("merge", "1");
});

test("what somebody says with GitHub's own reviews counts as well", () => {
  const head = pull(undefined, { isRead: false }), text = found => `Review at ${head} by Opus: ${found}\nStrict: no`;
  const say = (state, body = "", minutes = 1, login = "somebody") => edit(one => one.reviews.push({ authorAssociation: "MEMBER", author: { login }, state, body, submittedAt: ago(minutes) }));
  say("DISMISSED", text("nothing open"), 60);
  refuses(/^#1 has no review\./);
  say("COMMENTED", text("two things open"), 55);
  refuses(/two things open/);
  // The later one counts, although GitHub lists the comments apart.
  review(head, { more: { createdAt: ago(50) } });
  works("merge", "1");
  edit(one => one.state = "OPEN");
  say("CHANGES_REQUESTED", "", 30);
  say("COMMENTED", "", 20);
  say("APPROVED", "", 10, "another");
  refuses(/^somebody asked for changes of #1 at GitHub\./);
  say("APPROVED", "", 5);
  works("merge", "1");
});

test("a pull request that has another open one in it does not take that along", () => {
  const below = pull(undefined, { isRead: false }), other = { ...hub().pulls[0], number: 2, headRefOid: below };
  pull({ "b.txt": "b\n" }, { onto: below });
  change(now => now.pulls.push(other));
  refuses(/^#1 has all of #2 in it, /);
  // Nobody can merge that one here, so it must not hold up others.
  change(now => now.pulls[1].isCrossRepository = true);
  works("merge", "1");
  change((now) => {
    now.pulls[0].state = "OPEN";
    now.pulls[1].isCrossRepository = false;
  });
  refuses(/^#1 has all of #2 in it, /);
  change(now => now.pulls[1].headRefOid = git("rev-parse", "origin/trunk"));
  works("merge", "1");
});

/** #1 takes in another commit, and `more` is what somebody does by hand before that is a commit. */
function merged(onto, other, more = () => {}, check = GREEN) {
  git("checkout", "--quiet", "--detach", onto);
  spawnSync("git", ["merge", "--quiet", "--no-ff", "--no-commit", other], { cwd: repo });
  more();
  git("add", ".");
  git("commit", "--quiet", "-m", "Merge trunk");
  git("push", "--quiet", "--force", "origin", "HEAD:refs/heads/part");
  const headRefOid = git("rev-parse", "HEAD");
  git("checkout", "--quiet", "--detach", "origin/trunk");
  edit(one => one.headRefOid = headRefOid);
  says(headRefOid, "success", check);
  return headRefOid;
}

test("a review counts after trunk was merged in without a conflict, and after nothing else", () => {
  const read = pull(undefined, { isRead: false }), moved = trunk({ "b.txt": "b\n" });
  review(read);
  merged(read, moved, () => write(join(repo, "a.txt"), "something else\n"));
  refuses(/^The last review of #1 read \w{7}, and more than trunk came after that\. Somebody has to read \w{7}\.$/m);
  // Another branch is no trunk.
  const other = commit({ "c.txt": "c\n" }, { onto: "origin/trunk", branch: "other" });
  merged(read, other);
  refuses(/more than trunk came after that/);
  const clean = merged(read, moved);
  const twice = commit({}, { onto: clean, branch: "part" });
  edit(one => one.headRefOid = twice);
  says(twice, "success", GREEN);
  refuses(/more than trunk came after that/);
  merged(read, moved);
  works("merge", "1");
});

const DATA = { "crates/store/src/schema.sql": "CREATE TABLE a (b);\n" }, STRICT = "Passed the quick check, all of data, repeated 1 of 2: 12 tests, 1 skipped, in 39 min. Without the Mac's part";
test("a strict change needs a check with every guard of its area, and a strict review", () => {
  const head = pull(DATA);
  refuses(/^#1 is strict, and its check did not run all that guards data\. Put the line "Strict: data" into its text, /);
  says(head, "success", STRICT.replace("data", "rights"));
  refuses(/did not run all that guards data/);
  says(head, "success", STRICT);
  refuses(/^#1 has no strict review, which a change of data needs\./);
  review(head, { kind: "Strict review", strict: "Strict: no" });
  assert.match(works("merge", "1"), /Review by Opus at \w{7}, strict for data\./);
});

test("a change of only the scripts that decide needs a strict review, and no guard but their own tests", () => {
  const head = pull({ "scripts/check.mjs": "void 0;\n" });
  refuses(/^#1 has no strict review, which a change of rights needs\./);
  review(head, { kind: "Strict review" });
  works("merge", "1");
});

test("only what the branch itself changed makes it strict", () => {
  const head = pull();
  trunk(DATA);
  assert.equal(git("diff", "--name-only", "origin/trunk", head).includes("schema.sql"), true);
  works("merge", "1");
});

test("a word in the text or in any review makes a change strict, and none makes it less", () => {
  const head = pull(undefined, { body: "Why\r\n\r\nStrict: rights\r\n" });
  refuses(/did not run all that guards rights\./);
  edit(one => one.body = "Strict: no");
  review(head, { by: "Codex", strict: "Strict: data" });
  refuses(/did not run all that guards data\./);
  // Whoever reads it again takes nothing of that back.
  review(head, { by: "Codex", strict: "Strict: no" });
  refuses(/did not run all that guards data\./);
  says(head, "success", STRICT);
  refuses(/has no strict review/);
  review(head, { kind: "Strict review" });
  works("merge", "1");
});

test("a change of what starts an agent also needs the Mac's part", () => {
  const head = pull({ "crates/host/src/orchard/runs.rs": "fn a() {}\n" }, { check: STRICT.replace("data", "start") });
  review(head, { kind: "Strict review", strict: "Strict: start" });
  refuses(/^#1 can alter how an agent starts, and no Mac ran its part at \w{7}\. To play it: node scripts\/merge\.mjs mac 1 --at-github, or on a Mac without the last word$/m);
  says(git("rev-parse", "origin/trunk"), "success", "Passed the Mac's part: 5 tests", { context: "Mac" });
  refuses(/no Mac ran its part/);
  says(head, "error", "No result: somebody stopped it", { context: "Mac" });
  refuses(/the Mac's part did not pass at \w{7}: No result: .*\. To play it: node scripts\/merge\.mjs mac 1 --at-github, or on a Mac without the last word$/m);
  says(head, "success", "Passed the whole: 5 tests", { context: "Mac" });
  refuses(/the Mac's part did not pass at/);
  const none = hub(), PASSED = ["success", "Passed the Mac's part: 5 tests, 1 skipped, in 22 min"], RED = ["failure", "Failed: Rust: the Mac's part"];
  // Whichever came first, the red one counts.
  for (const both of [[RED, PASSED], [PASSED, RED], [RED, PASSED, PASSED]]) {
    for (const [state, words] of both) says(head, state, words, { context: "Mac" });
    refuses(/the Mac's part did not pass at \w{7}: Failed: Rust: the Mac's part\. What helps is a new commit with the repair, and not another run of this one\.$/m);
    write(join(root, "hub.json"), JSON.stringify(none));
  }
  says(head, ...PASSED, { context: "Mac" });
  says(head, "pending", "The Mac's part runs", { context: "Mac" });
  works("merge", "1");
});

test("the Mac's part counts after trunk was merged in without a conflict, and after nothing else, also on a Mac", () => {
  const runs = "crates/host/src/orchard/runs.rs", check = STRICT.replace("data", "start"), PASSED = "Passed the Mac's part: 5 tests, 1 skipped, in 22 min";
  const ran = pull({ [runs]: "fn a() {}\n", "shared.txt": "mine\n" }, { check, isRead: false });
  const ofMac = (at, state, description) => says(at, state, description, { context: "Mac" });
  const again = (...how) => {
    const head = merged(...how);
    review(head, { kind: "Strict review", strict: "Strict: start" });
    return head;
  };
  ofMac(ran, "success", PASSED);
  const moved = trunk({ "b.txt": "b\n" }), none = /and no Mac ran its part at \w{7}\. To play it: /;
  // A line that is of neither side, in a file of the change, in one of trunk and in a new one.
  for (const file of [runs, "b.txt", "new.txt"]) {
    again(ran, moved, () => write(join(repo, file), "fn smuggled() {}\n"), check);
    refuses(none);
  }
  const other = commit({ "c.txt": "c\n" }, { onto: "origin/trunk", branch: "other" });
  again(ran, other, undefined, check);
  refuses(none);
  // One more commit after a clean merge, and the other way round.
  const clean = again(ran, moved, undefined, check), more = commit({ [runs]: "fn b() {}\n" }, { onto: clean, branch: "part" });
  edit(one => one.headRefOid = more);
  says(more, "success", check);
  review(more, { kind: "Strict review", strict: "Strict: start" });
  refuses(none);
  again(more, trunk({ "d.txt": "d\n" }), undefined, check);
  refuses(none);
  // Trunk came in twice.
  const last = again(clean, git("rev-parse", "origin/trunk"), undefined, check);
  // A later no counts, also if a second run passed there, and one that only runs is none.
  const unread = hub();
  ofMac(clean, "failure", "Failed: Rust: the Mac's part");
  refuses(new RegExp(`the Mac's part did not pass at ${clean.slice(0, 7)}: Failed: Rust`));
  ofMac(clean, "success", PASSED);
  refuses(new RegExp(`the Mac's part did not pass at ${clean.slice(0, 7)}: Failed: Rust`));
  write(join(root, "hub.json"), JSON.stringify(unread));
  ofMac(last, "error", "No result: somebody stopped it");
  refuses(new RegExp(`the Mac's part did not pass at ${last.slice(0, 7)}: No result`));
  change(now => now.statuses = now.statuses.filter(one => one.context !== "Mac" || one.sha === ran));
  ofMac(last, "pending", "The Mac's part runs");
  // A no at a commit that somebody took out of the branch would be lost, so there an earlier yes does not count.
  for (const how of [now => now.pulls[0].pushedOver = true, now => now.isSilent = ["graphql"]]) {
    const before = hub();
    change(how);
    refuses(none);
    ofMac(last, "error", "No result: somebody stopped it");
    refuses(/the Mac's part did not pass at/);
    ofMac(last, "success", PASSED);
    assert.doesNotMatch(works("merge", "1"), /only trunk came after that/);
    write(join(root, "hub.json"), JSON.stringify(before));
  }
  // GitHub gives a hundred at once, and a no may stand behind them.
  const few = hub();
  ofMac(last, "failure", "Failed: Rust: the Mac's part");
  change(now => now.statuses.unshift(...Array.from({ length: 199 }, () => ({ sha: last, context: "Other", state: "success", description: "", created_at: ago(0) })), now.statuses.find(one => one.sha === last && one.context === "Linux")));
  ofMac(last, "success", PASSED);
  refuses(/the Mac's part did not pass at \w{7}: Failed: Rust/);
  assert.match(run("mac", "1").error, /^The Mac's part of \w{7} is red\./m);
  write(join(root, "hub.json"), JSON.stringify(few));
  // A conflict that somebody solved needs a new one, whatever they made of it.
  const against = trunk({ "shared.txt": "theirs\n" });
  for (const solved of ["mine\n", "theirs\n", "both\n"]) {
    again(last, against, () => write(join(repo, "shared.txt"), solved), check);
    refuses(none);
  }
  edit(one => one.headRefOid = last);
  git("push", "--quiet", "--force", "origin", `${last}:refs/heads/part`, `${git("rev-parse", `${against}^`)}:refs/heads/trunk`);
  git("fetch", "--quiet", "origin", "+refs/heads/trunk:refs/remotes/origin/trunk");
  assert.match(works("merge", "1"), new RegExp(`The Mac's part passed at ${ran.slice(0, 7)}, and only trunk came after that\\.`));
});

test("after an hour of a red trunk only a repair merges, and one that contains the fault", () => {
  const begin = git("rev-parse", "origin/trunk");
  says(begin, "success", "Passed the whole: 5 tests", { minutes: 300 });
  const bad = trunk({ "bad.txt": "bad\n" });
  // Its logs say that nothing failed which could guard something.
  whole(bad, "failure", "Red, and real: Web", ["FAIL  Format"], { minutes: 90 });
  // Asked for once more, and red again. It counts from the first time, and from the first commit.
  whole(bad, "failure", "Red, and real: Web", ["FAIL  Format"], { minutes: 5 });
  whole(trunk({ "more.txt": "more\n" }), "failure", "Red, and real: Web", ["FAIL  Format"], { minutes: 1 });
  pull(undefined, { onto: begin });
  refuses(new RegExp(`^trunk is red for (89|90) minutes, since ${bad.slice(0, 7)}: Red, and real: Web\\. After 60 only a repair merges\\.`));
  refuses(/^#1 does not contain \w{7}, where trunk became red/, "merge", "1", "--repairs", "It takes it back");
  pull(undefined, { onto: bad });
  assert.match(works("merge", "1", "--repairs", "It takes it back"), /trunk is red for/);
  // What it says itself does not stand in its own way, if GitHub was busy.
  change((now) => {
    now.pulls[0].state = "OPEN";
    now.pulls[0].comments.push({ authorAssociation: "OWNER", createdAt: ago(0), body: `${now.said[0]} See review-a-pull-request.` });
  });
  works("merge", "1", "--repairs", "It takes it back");
  assert.match(hub().said[0], /^trunk is red for .*says whoever merges: It takes it back$/);
});

test("a trunk that is red for less than an hour, only by chance or no longer stops nobody", () => {
  const at = trunk({ "bad.txt": "bad\n", "web/tests/browser/quiet.spec.ts": "// Guards nothing\ntest(\"a\", () => {});\n" });
  change(now => now.checks.push({ sha: at, output: { text: '\n\n<!-- again [{"file":"web/tests/browser/quiet.spec.ts","name":"a","step":"Browser: test:browser","project":"phone","is":"held","by":"Linux"}] -->' } }));
  for (const [first, second] of [[["failure", "Red, and real: Web", 50]], [["failure", "Red by chance only: 1 test passed in all tries", 500]], [["failure", "Red, and real: Web", 500], ["success", "Passed the whole: 5 tests", 5]]]) {
    change(now => now.statuses = []);
    // What failed guards nothing.
    for (const [state, says_, minutes] of [first, second].filter(Boolean)) whole(at, state, says_, ["FAIL  Format"], { minutes });
    pull();
    assert.equal(/trunk is red/.test(works("merge", "1")), !second && first[1].startsWith("Red, and"));
  }
  // Less than the whole ends no fault.
  change(now => now.statuses = []);
  says(at, "failure", "Red, and real: Web", { minutes: 90 });
  says(at, "success", GREEN, { minutes: 5 });
  pull();
  refuses(/^trunk is red for/);
});

/** What a whole run of trunk leaves: its status, and the log of its job with a line for each test. */
function whole(at, state, words, tests, { context = "Linux", minutes = 5 } = {}) {
  const id = 500 + Object.keys(hub().jobs).length;
  says(at, state, words, { context, minutes });
  change((now) => {
    now.statuses[0].target_url = `https://example.test/actions/runs/${id}`;
    now.jobs[id] = [{ id, name: context === "Linux" ? "Check" : "Result", head_sha: at }];
    now.logs[id] = tests.map(line => `2026-12-29T00:00:00Z Test: ${line}`).join("\n");
  });
}
const HUB = { context: "Linux at GitHub" }, KEY = "journeys/one-tap.rs › it_counts_once", TESTS = ["passed  Rust: the tests  one-tap it_counts_once", "passed  Web  a page"];
/** A guarding test that failed once at this commit on the owner's computer and passed on GitHub's. */
function failsOnce(at, more = {}) {
  whole(at, "failure", "Red by chance only: 1 test passed in all tries", ["failed  Rust: the tests  one-tap it_counts_once"], { minutes: 4 });
  whole(at, "success", "Passed the whole: 5 tests", TESTS, HUB);
  const one = { commit: at, file: "journeys/one-tap.rs", name: "it_counts_once", step: "Rust: the tests", is: "held", by: "Linux", said: "---- one-tap it_counts_once stdout ----\nit broke" };
  change(now => now.checks.push({ sha: at, output: { text: `What it reads:\n\n<!-- again ${JSON.stringify([one])} -->` }, ...more }));
}
/** A run of repeat.yml. */
function repeats(at, is = "success", more = {}) {
  change((now) => {
    const number = now.runs.length + 1, id = 900 + number;
    now.runs.unshift({ id, run_number: number, run_attempt: 1, status: "completed", conclusion: is, event: "workflow_dispatch", path: ".github/workflows/repeat.yml", head_branch: "trunk", head_sha: git("rev-parse", "origin/trunk"),
      display_title: `Repeat at ${at}, whole file: ${KEY}`, created_at: ago(1), html_url: `https://example.test/actions/runs/${id}`, ...more });
    now.jobs[id] = [{ id, name: "Repeat", steps: ["Measure", "Play", "What came out"].map(name => ({ name, conclusion: name === "Measure" ? "success" : is })) }];
  });
}
const journey = "// Guards tap: a tap counts once\n#[test]\nfn it_counts_once() {}\n";

test("a guarding test that failed once leaves trunk open and has to be repeated, and one that fails at rest closes it", () => {
  const at = trunk({ "journeys/one-tap.rs": journey });
  failsOnce(at);
  pull();
  const TODO = new RegExp(`^To do, although trunk stays open: this test guards something and failed once at ${at.slice(0, 7)}, and passed on the other computer: ${KEY}\\. Nobody has repeated it at rest yet, and it has to be done at once\\. This plays it 20 times, a number that nobody can change, and one failure among them closes trunk: node scripts/repeat-at-rest\\.mjs ${at} "${KEY}"$`, "m");
  const merges = (pattern) => {
    assert.match(works("merge", "1"), pattern);
    edit(one => one.state = "OPEN");
  };
  merges(TODO);
  assert.match(run("status").out, TODO);
  assert.match(run("status").out, /^trunk is not red\.$/m);
  // A tag can be called like the branch, and somebody may start the workflow as it is on any other branch.
  for (const more of [{ head_sha: hub().pulls[0].headRefOid }, { head_branch: "part" }, { event: "push" }, { path: ".github/workflows/other.yml" }]) {
    repeats(at, "success", more);
    merges(TODO);
  }
  repeats(at);
  // Whoever writes a status can let it name the run of another commit.
  const its = hub().jobs;
  change(now => Object.values(now.jobs).flat().filter(one => one.name === "Result").forEach(one => one.head_sha = "0".repeat(40)));
  refuses(/^trunk is closed, .*Nobody can read which tests "Linux at GitHub" played there/);
  change(now => now.jobs = its);
  assert.doesNotMatch(works("merge", "1"), /To do/);
  assert.doesNotMatch(run("status").out, /To do/);
  edit(one => one.state = "OPEN");
  repeats(at, "failure");
  repeats(at);
  refuses(/^trunk is closed, because this test guards something .*It failed again when it was repeated at rest: https:\/\/example\.test\/actions\/runs\/906\. Until that is over only a repair merges\. If this is one: merge 1 --repairs "<how>"$/m);
  assert.match(run("status").out, /^trunk is closed, .*\nOnly a repair merges now\.$/m);
  // Its repair merges, if it has the commit in it. What this script says of that is no review that nobody can read.
  assert.match(works("merge", "1", "--repairs", "One tap is one tap"), /^trunk is closed, because this test guards something /m);
  assert.match(hub().said[0], /^trunk is closed, .*says whoever merges: One tap is one tap$/);
  change(now => Object.assign(now.pulls[0], { state: "OPEN" }).comments.push({ authorAssociation: "OWNER", createdAt: ago(0), body: now.said[0] }));
  works("merge", "1", "--repairs", "One tap is one tap");
  pull(undefined, { onto: `${at}^` });
  refuses(new RegExp(`^#1 does not contain ${at.slice(0, 7)}, where trunk became red`), "merge", "1", "--repairs", "It takes it back");
});

test("only what GitHub's own check left counts, only of what guards something, and what it does not say closes", () => {
  const at = trunk({ "journeys/one-tap.rs": journey });
  failsOnce(at, { app: "somebody" });
  repeats(at, "failure");
  pull();
  // Without the record of GitHub's own app the log has the name, and without that nobody knows it.
  const TOLD = /^trunk is closed, because this test guards something .*It failed again when it was repeated/;
  refuses(TOLD);
  const { logs } = hub();
  change(now => now.logs = Object.fromEntries(Object.keys(now.logs).map(id => [id, ""])));
  // A repair can merge even then.
  assert.match(run("merge", "1").error, new RegExp(`^trunk is closed, because nobody can read which test failed once at ${at.slice(0, 7)}\\. "Linux" is red by chance, and nobody can read yet which tests that were\\. If that`));
  assert.match(run("status").out, /^trunk is closed, because nobody can read [^]*^#1 Part$/m);
  works("merge", "1", "--repairs", "One tap is one tap");
  edit(one => one.state = "OPEN");
  change((now) => {
    delete now.checks[0].app;
    now.checks[0].output.text = now.checks[0].output.text.replace('"by":"Linux"', '"by":"Linux at GitHub"');
  });
  assert.match(run("merge", "1").error, /nobody can read which test failed once/, "that is what the other computer found");
  change(now => now.checks[0].output.text = now.checks[0].output.text.replace("Linux at GitHub", "Linux"));
  refuses(TOLD);
  const more = /^trunk is closed, because nobody can read .* GitHub has more records/;
  for (const [how, why] of [[now => now.hasMoreChecks = true, more], [now => now.hasMoreRuns = true, more], [now => now.checks[0].output.text = "Something else", /^trunk is closed, because nobody can read .* The check "Failed by chance" does not say which test failed$/m]]) {
    const before = hub();
    change(how);
    assert.match(run("merge", "1").error, why);
    write(join(root, "hub.json"), JSON.stringify(before));
  }
  // The other computer can leave a record of its own at the same commit.
  const alone = hub();
  change(now => Object.assign(now, { logs, runs: [] }));
  for (const nth of [0, 1]) {
    change(now => now.checks.splice(nth, 0, { sha: at, output: { text: '\n\n<!-- again [{"file":"journeys/other.rs","name":"it_waits","step":"Rust: the tests","is":"held","by":"Linux at GitHub"}] -->' } }));
    refuses(/^trunk is closed, because this test guards something .*: journeys\/other\.rs › it_waits\. /);
    change(now => now.checks.splice(nth, 1));
  }
  write(join(root, "hub.json"), JSON.stringify(alone));
  const quiet = trunk({ "journeys/one-tap.rs": journey.replace("Guards tap: a tap counts once", "Guards nothing") });
  change((now) => {
    Object.assign(now.checks[0], { sha: quiet });
    for (const one of now.statuses.filter(one => one.sha === at)) one.sha = quiet;
    now.runs = [];
  });
  assert.doesNotMatch(works("merge", "1"), /To do/);
});

test("what failed before the rule came to trunk was decided by hand and closes nothing", () => {
  git("rm", "--quiet", "scripts/failed-once.mjs");
  git("commit", "--quiet", "--amend", "-m", "Before the rule");
  const before = trunk({ "journeys/one-tap.rs": journey }, "HEAD"), rule = readFileSync(fileURLToPath(new URL("failed-once.mjs", import.meta.url)), "utf8");
  failsOnce(before);
  const from = trunk({ "scripts/failed-once.mjs": rule });
  pull();
  works("merge", "1");
  edit(one => one.state = "OPEN");
  failsOnce(from);
  change(now => now.issues.push({ number: 9, state: "open", labels: [], html_url: "x", body: `x\n\n<!-- chance ${JSON.stringify({ key: KEY, commits: [before], until: "2099-01-01T00:00:00Z" })} -->` }));
  assert.match(works("merge", "1"), new RegExp(`^To do, .* failed once at ${from.slice(0, 7)}, .*Nobody has repeated`, "m"));
  // Whoever takes the file away and brings it again forgets nothing by that.
  git("checkout", "--quiet", "--detach", "origin/trunk");
  git("rm", "--quiet", "scripts/failed-once.mjs");
  git("commit", "--quiet", "-m", "Away");
  trunk({ "scripts/failed-once.mjs": rule }, "HEAD");
  pull();
  assert.match(works("merge", "1"), new RegExp(`^To do, .* failed once at ${from.slice(0, 7)}, `, "m"));
});

test("after a second failure only a merged change opens trunk that names the cause in its text and in its strict review", () => {
  const first = trunk({ "journeys/one-tap.rs": journey }), second = trunk({ "b.txt": "b\n" }), quiet = trunk({ "quiet.txt": "quiet\n" }), CAUSE = `Cause of ${KEY}: two taps met`;
  failsOnce(first);
  failsOnce(second);
  for (const at of [first, second]) repeats(at);
  pull();
  refuses(new RegExp(`^trunk is closed, .* failed at ${second.slice(0, 7)}: .*It failed at 2 commits, so its cause has to be known\\.`));
  const head = commit({ "c.txt": "c\n" }, { onto: "origin/trunk", branch: "repair" });
  git("checkout", "--quiet", "--detach", "origin/trunk");
  git("merge", "--quiet", "--no-ff", "-m", "Merge pull request #7 from somebody/repair", head);
  git("push", "--quiet", "origin", "HEAD:refs/heads/trunk");
  git("fetch", "--quiet", "origin");
  const oid = git("rev-parse", "HEAD"), seven = (how = {}, read = {}, lines = CAUSE) => change((now) => {
    const { found = "nothing open", kind = "Strict review", at = head, createdAt = ago(3), ...more } = read;
    now.pulls = [now.pulls.find(one => one.number === 1), { number: 7, state: "MERGED", headRefOid: head, mergedAt: ago(2), mergeCommit: { oid }, body: `Why\n\n${CAUSE}\n`, reviews: [],
      lastEditedAt: ago(3), comments: [{ ...more, authorAssociation: "OWNER", createdAt, body: `${kind} at ${at} by Opus: ${found}\nStrict: rights\n\n${lines}\n` }], ...how }];
  });
  pull();
  for (const [name, ...how] of [["its text says nothing", { body: "Why\n" }], ["the reader does not say it too", {}, {}, "What I read."], ["nobody read it strictly", {}, { kind: "Review" }], ["something is open", {}, { found: "one thing open" }],
    ["somebody wrote it after the merge", {}, { createdAt: ago(1) }], ["somebody changed the text after the merge", { lastEditedAt: ago(1) }], ["somebody changed the review", {}, { includesCreatedEdit: true }], ["it was read before its last commit", {}, { at: `${head}^` && first }], ["another commit brought it", { mergeCommit: { oid: head } }], ["of another test", { body: CAUSE.replace("once", "twice") }]]) {
    seven(...how);
    assert.match(run("merge", "1").error, /It failed at 2 commits/, name);
  }
  seven();
  works("merge", "1");
  // A cause ends what was before it. If it also was more than chance, a whole run has to be green with it, on either computer.
  const GREEN_NOW = /^trunk is closed, .* failed at \w{7}: .*Its cause is known, and now a whole run has to be green with that change in it, and this test has to pass there\./, before = hub();
  edit(one => one.state = "OPEN");
  repeats(quiet, "failure");
  refuses(GREEN_NOW);
  whole(oid, "success", "Passed the whole: 5 tests", TESTS, { minutes: 1 });
  works("merge", "1");
  write(join(root, "hub.json"), JSON.stringify(before));
  edit(one => one.state = "OPEN");
  repeats(first, "failure");
  refuses(GREEN_NOW);
  whole(second, "success", "Passed the whole: 5 tests", TESTS, { minutes: 1 });
  refuses(GREEN_NOW);
  // The test passed there, but not all did.
  whole(oid, "failure", "Red, and real: Format", ["FAIL  Format", ...TESTS], { minutes: 1 });
  assert.match(run("merge", "1").error, /now a whole run has to be green with that change in it/);
  assert(!isMerged());
  whole(oid, "success", "Passed the whole: 5 tests", TESTS, { ...HUB, minutes: 1 });
  works("merge", "1");
});

test("a failure counts wherever trunk saw it: for real, at rest at another commit, or in an issue", () => {
  const files = { "journeys/one-tap.rs": journey, "web/tests/browser/quiet.spec.ts": "// Guards nothing\ntest(\"a\", () => {});\n" }, first = trunk(files), BAD = ["failed  Rust: the tests  one-tap it_counts_once"];
  const green = trunk({ "b.txt": "b\n" }), second = trunk({ "c.txt": "c\n" }), TWICE = new RegExp(`^trunk is closed, .* failed at ${second.slice(0, 7)}: ${KEY}\\. It failed at 2 commits`);
  failsOnce(second);
  repeats(second);
  pull();
  const clean = hub(), again = () => write(join(root, "hub.json"), JSON.stringify(clean));
  works("merge", "1");
  // The log names the program and not its file.
  for (const [tests, says] of [[BAD, TWICE], [["failed  Browser: test:browser  [phone] › tests/browser/quiet.spec.ts:2:1 › a"], undefined], [[], /^trunk is closed, because nobody can read which test failed once at \w{7}\. "Linux" is red there/]]) {
    again();
    whole(first, "failure", "Red, and real: Something", tests, { minutes: 50 });
    whole(green, "success", "Passed the whole: 5 tests", TESTS, { minutes: 40 });
    if (says) refuses(says);
    else works("merge", "1");
  }
  // Whoever starts the run of a commit again, which then passes, hides neither what it said first nor which tests that were.
  again();
  whole(first, "failure", "Red, and real: Something", BAD, { minutes: 50 });
  change((now) => {
    const { target_url } = now.statuses[0], id = target_url.split("/").at(-1);
    now.tries = { [first]: 2 };
    now.statuses.unshift({ ...now.statuses[0], state: "success", description: "Passed the whole: 5 tests", created_at: ago(30) });
    now.jobs[id] = [{ ...now.jobs[id][0], started_at: ago(55), completed_at: ago(49) }, { ...now.jobs[id][0], id: 1, started_at: ago(35), completed_at: ago(29) }];
    now.logs[1] = "2026-12-29T00:00:00Z Test: passed  Rust: the tests  one-tap it_counts_once";
  });
  whole(green, "success", "Passed the whole: 5 tests", TESTS, { minutes: 20 });
  refuses(TWICE);
  // The same for the computer where it passed, whichever of its tries failed.
  for (const [first_, last_] of [["failed", "passed"], ["passed", "failed"]]) {
    again();
    change((now) => {
      const its = now.statuses.find(one => one.sha === second && one.context === "Linux at GitHub"), id = its.target_url.split("/").at(-1), RED = { state: "failure", description: "Red, and real: Rust: the tests" };
      now.statuses.push({ ...its, ...first_ === "failed" && RED, created_at: ago(30) });
      if (last_ === "failed") Object.assign(its, RED);
      now.jobs[id] = [{ ...now.jobs[id][0], id: 1, started_at: ago(35), completed_at: ago(29) }, { ...now.jobs[id][0], started_at: ago(6), completed_at: ago(4) }];
      Object.assign(now.logs, Object.fromEntries([[1, first_], [id, last_]].map(([job, is]) => [job, `2026-12-29T00:00:00Z Test: ${is}  Rust: the tests  one-tap it_counts_once`])));
    });
    assert.match(run("merge", "1").error, /^trunk is closed, .*It has not passed on another computer/m, `first ${first_}, then ${last_}`);
  }
  again();
  change(now => now.isSilent = ["repeat.yml/runs"]);
  refuses(/^trunk is closed, because GitHub does not say how the repeats at rest ended/);
  works("merge", "1", "--repairs", "GitHub is silent");
  // Beside what failed for real another one can fail by chance, and that is no second failure.
  again();
  change((now) => {
    now.statuses.find(one => one.sha === second && one.context === "Linux").description = "Red, and real: Browser: test:browser";
    now.logs[now.statuses.find(one => one.sha === second && one.context === "Linux").target_url.split("/").at(-1)] += "\n2026-12-29T00:00:00Z Test: failed  Browser: test:browser  [phone] › tests/browser/quiet.spec.ts:2:1 › a";
  });
  whole(trunk({ "d.txt": "d\n" }), "success", "Passed the whole: 5 tests", TESTS, { minutes: 1 });
  works("merge", "1");
  again();
  repeats(green, "failure");
  refuses(TWICE);
  // More than a hundred others came after that one.
  change(now => now.runs.unshift(...Array.from({ length: 100 }, (_, at) => ({ ...now.runs[0], id: 2000 + at, run_number: 102 - at, conclusion: "success", display_title: "Another" }))));
  refuses(TWICE);
  // Whoever starts it again hides nothing.
  again();
  change((now) => {
    Object.assign(now.runs[0], { run_attempt: 2 });
    now.jobs[now.runs[0].id].unshift({ id: 1, name: "Repeat", steps: [{ name: "Measure", conclusion: "success" }, { name: "Play", conclusion: "failure" }, { name: "What came out", conclusion: "failure" }] });
  });
  refuses(/^trunk is closed, .*It failed again when it was repeated at rest/);
  // An issue also remembers a commit that only a branch had, or one from before the rule.
  for (const [at, says] of [[green, TWICE], [hub().pulls[0].headRefOid, undefined]]) {
    again();
    change(now => now.issues.push({ number: 9, state: "open", labels: [], html_url: "x", body: `x\n\n<!-- chance ${JSON.stringify({ key: KEY, commits: [at], until: "2099-01-01T00:00:00Z" })} -->` }));
    if (says) refuses(says);
    else works("merge", "1");
  }
  again();
  assert.match(run("status").out, new RegExp(`^No issue remembers yet what failed by chance at ${second.slice(0, 7)}: it_counts_once\\. This opens or renews it: node scripts/merge\\.mjs chance ${second}$`, "m"));
  change(now => now.issues.push({ number: 9, state: "open", labels: [], html_url: "x", body: `x\n\n<!-- chance ${JSON.stringify({ key: KEY, commits: [second], until: "2099-01-01T00:00:00Z" })} -->` }));
  assert.doesNotMatch(run("status").out, /No issue remembers/);
});

test("one break counts once, and it is over once the test passed on the same computer", () => {
  const files = { "journeys/one-tap.rs": journey, "web/tests/browser/loud.spec.ts": "// Guards tap: a tap\ntest(\"a\", () => {});\n", "web/tests/browser/quiet.spec.ts": "// Guards nothing\ntest(\"a\", () => {});\n" };
  const [a, b, c, end] = [files, { "b.txt": "b\n" }, { "c.txt": "c\n" }, { "d.txt": "d\n" }].map(some => trunk(some));
  pull();
  const clean = hub(), of = is => [`${is}  Rust: the tests  one-tap it_counts_once`], RED = of("failed"), GOOD = of("passed"), page = (name, screen = "phone") => `failed  Browser: test:browser  [${screen}] › tests/browser/${name}.spec.ts:2:1 › a`;
  const TWICE = /^trunk is closed, .*It failed at 2 commits/m, NAMELESS = /^trunk is closed, .*nobody can read which tests that were, and one of them may have failed at another commit too/m;
  /** Each result, the oldest first: where, whether that run is red, and its lines. All ends with a green one, which names each test like a real one. */
  const course = (says_, results, how = () => {}) => {
    write(join(root, "hub.json"), JSON.stringify(clean));
    const all = [...new Set([...GOOD, ...results.flatMap(([, , tests]) => tests ?? []).filter(line => line.startsWith("failed  ")).map(line => line.replace("failed", "passed"))])];
    for (const [nth, [at, isRed, tests, who = {}]] of [...results, [end, false, all], [end, false, all, HUB]].entries()) {
      whole(at, isRed ? "failure" : "success", isRed === "by chance" ? "Red by chance only: 1 test passed in all tries" : isRed ? "Red, and real: Something" : "Passed the whole: 5 tests", tests, { ...who, minutes: 90 - 10 * nth });
      if (isRed === "by chance") change(now => now.checks.push({ sha: at, output: { text: '\n\n<!-- again [{"file":"web/tests/browser/quiet.spec.ts","name":"a","step":"Browser: test:browser","project":"phone","is":"held","by":"Linux"}] -->' } }));
    }
    change((now) => {
      now.tries = Object.fromEntries([a, b, c, end].map(at => [at, now.statuses.filter(one => one.sha === at && one.context === "Linux").length]));
      how(now);
    });
    const { error } = run("merge", "1");
    if (says_) assert.match(error, says_, JSON.stringify(results));
    else assert.equal(error, "", JSON.stringify(results));
  };
  course(undefined, [[a, true, RED], [b, true, RED]]);
  course(new RegExp(`${KEY}\\. It failed at 2 commits`), [[a, true, RED], [b, false, GOOD], [c, true, RED]]);
  course(TWICE, [[a, true, RED], [b, false, GOOD, HUB], [c, true, RED]]);
  // At the same commit the time decides.
  course(TWICE, [[a, true, RED], [a, false, GOOD], [b, true, RED]]);
  course(undefined, [[a, true, RED], [b, true, RED], [b, false, GOOD]]);
  course(undefined, [[a, false, GOOD], [a, true, RED], [b, true, RED]]);
  course(TWICE, [[a, true, RED], [a, false, GOOD], [b, true, RED]], (now) => {
    now.unlisted = a;
    delete now.tries[a];
  });
  course(undefined, [[a, true, RED], [a, true, RED]]);
  course(/^trunk is closed, .*It failed 2 times at this commit/m, [[a, true, RED], [a, false, GOOD], [a, true, RED]]);
  // Whoever starts a run again that was red by chance sees the second failure, also if only one of both left its record, or none.
  const AGAIN = `\n\n<!-- again ${JSON.stringify([{ file: "journeys/one-tap.rs", name: "it_counts_once", step: "Rust: the tests", is: "held", by: "Linux", said: "---- one-tap it_counts_once stdout ----\nit broke" }])} -->`, again = now => now.checks = [{ sha: a, output: { text: AGAIN } }];
  course(undefined, [[a, "by chance", RED], [a, false, GOOD, HUB]], again);
  for (const how of [again, now => now.checks = []]) course(/^trunk is closed, .*It failed 2 times at this commit/m, [[a, "by chance", RED], [a, "by chance", RED], [a, false, GOOD, HUB]], how);
  course(undefined, [[a, "by chance", RED], [a, "by chance", [page("quiet")]], [a, false, GOOD, HUB]], again);
  // Which of them left it nobody knows, so each log is read.
  course(/^trunk is closed, .*it_counts_once\. It has not passed on another computer/m, [[a, "by chance", [page("quiet")]], [a, "by chance", RED], [a, false, of("skipped"), HUB]], now => now.checks.splice(1));
  course(/^trunk is closed, .*nobody can read yet which tests that were/m, [[a, "by chance", [page("quiet")]], [a, "by chance", []]], now => now.checks.splice(1));
  // Both failed for real by something else, and what else failed in them nobody can read.
  for (const lines of [[], ["FAIL  Rust: the tests"]]) course(/^trunk is closed, .*It failed 2 times at this commit/m, [[a, true, lines], [a, true, lines], [a, false, GOOD, HUB]], again);
  course(undefined, [[a, true, []], [a, false, GOOD, HUB]], again);
  // A try speaks for itself, and another one fills no gap of it.
  const two = now => (now.checks.splice(1), now.statuses.filter(one => one.sha === a && one.context === "Linux").at(-1).description = "Red by chance only: 2 tests passed in all tries");
  for (const lines of [[page("quiet")], [page("quiet"), "1 of 2 named  Browser: test:browser"]]) course(/^trunk is closed, .*nobody can read yet which tests that were/m, [[a, "by chance", RED], [a, "by chance", lines], [a, false, GOOD, HUB]], lines.length === 1 ? two : now => now.checks.splice(1));
  course(/^trunk is closed, .*It has not passed on another computer/m, [[a, "by chance", RED], [a, "by chance", RED, HUB]], again);
  // A run that is red because of something else can say that this test passed, and one by chance ends a red as it does in merge.mjs.
  course(TWICE, [[a, true, RED], [b, true, ["FAIL  Format", ...GOOD]], [c, true, RED]]);
  course(undefined, [[a, true, RED], [b, true, ["FAIL  Format"]], [c, true, RED]]);
  course(TWICE, [[a, true, RED], [b, "by chance", [page("quiet")]], [c, true, RED]]);
  // Without its name it may be the same test, but a build has none.
  for (const lines of [["FAIL  Rust: the tests"], [], ["failed  Contracts  x", "1 of 2 named  Contracts"]]) course(NAMELESS, [[a, true, lines], [b, false, GOOD], [c, true, RED]]);
  course(undefined, [[a, true, ["FAIL  Rust: the tests"]], [b, true, RED]]);
  for (const last of [RED, ["FAIL  Rust: the tests"]]) course(NAMELESS, [[a, true, ["FAIL  Rust: the tests"]], [b, true, ["FAIL  Format", ...GOOD]], [c, true, last]]);
  course(undefined, [[a, true, ["FAIL  Rust: the tests"]], [b, true, ["FAIL  Format"]], [c, true, ["FAIL  Rust: the tests"]]]);
  course(undefined, [[a, true, ["FAIL  Rust: the tests"]], [b, true, ["FAIL  Format", "passed  Web  x"]], [c, true, RED]]);
  // Each run without all names is asked, also a later one of the same break, and its log can say that this test passed there.
  const PART = ["failed  Contracts  x", "1 of 2 named  Contracts"], recordAt = at => now => now.checks = [{ sha: at, output: { text: AGAIN } }];
  course(NAMELESS, [[a, true, RED], [b, true, [...PART, ...GOOD]], [c, true, PART]]);
  course(undefined, [[a, true, RED], [b, true, PART], [c, true, PART]]);
  course(undefined, [[a, true, [...PART, ...GOOD]], [b, false, GOOD], [c, true, RED]]);
  course(undefined, [[a, true, [...PART, ...GOOD]], [b, false, GOOD], [c, "by chance", RED], [c, false, GOOD, HUB]], recordAt(c));
  course(NAMELESS, [[a, true, PART], [b, false, GOOD], [c, "by chance", RED], [c, false, GOOD, HUB]], recordAt(c));
  course(undefined, [[a, "by chance", RED], [a, true, [...PART, ...GOOD]], [a, false, GOOD, HUB]], recordAt(a));
  course(NAMELESS, [[a, true, [...PART, ...GOOD]], [a, true, PART, HUB], [b, false, GOOD], [b, false, GOOD, HUB], [c, true, RED]]);
  // A break that lasts closes nothing by itself, whatever else passed in it, and on both computers.
  const ALL = [...PART, "passed  Web  x", ...GOOD], BOTH = [[a, true, ALL], [a, true, ALL, HUB], [b, true, ALL], [b, true, ALL, HUB]];
  course(undefined, [[a, true, ALL], [b, true, ALL], [c, true, ALL]]);
  course(undefined, BOTH);
  course(NAMELESS, [...BOTH, [c, false, GOOD], [c, true, ALL, HUB]]);
  // Two such runs hide the same test only in a step that can hide one in both. If that step passed in between, it is another break.
  const LAST = "FAIL  Rust: the tests", FORMAT = "FAIL  Format", KIND = "Kind: deployment", x = "passed  Contracts  x";
  course(NAMELESS, [[a, true, PART], [b, true, ALL], [c, true, PART]]);
  course(undefined, [[a, true, PART], [b, true, ALL], [c, true, ALL]]);
  course(undefined, [[a, true, ALL], [b, true, ALL], [c, true, PART]]);
  course(NAMELESS, [[a, true, ["FAIL  Contracts", x]], [b, true, [FORMAT, x]], [c, true, ["FAIL  Contracts", x]]]);
  for (const line of [`pass  ${KIND}`, `1 of 2 named  ${KIND}`]) course(NAMELESS, [[a, true, [`FAIL  ${KIND}`]], [b, true, [FORMAT, line]], [c, true, [`FAIL  ${KIND}`]]]);
  for (const line of [`not run  ${KIND}`, "passed  Web  x"]) course(undefined, [[a, true, [`FAIL  ${KIND}`, "passed  Web  x"]], [b, true, [FORMAT, line]], [c, true, [`FAIL  ${KIND}`]]]);
  for (const isRed of [true, false]) course(undefined, [[a, true, ["FAIL  Contracts", `pass  ${KIND}`]], [b, isRed, [...isRed ? [FORMAT] : [], x, `pass  ${KIND}`]], [c, true, [`FAIL  ${KIND}`, x]]]);
  // One that has another name by now is a step of which neither says anything, and so is each step of a log that nobody can read.
  course(NAMELESS, [[a, true, ["FAIL  Contracts"]], [b, true, [FORMAT, "1 of 2 named  Contracts of today"]], [c, true, ["FAIL  Contracts"]]]);
  for (const lines of [[], [x]]) course(NAMELESS, [[a, true, []], [b, false, lines], [c, true, []]]);
  course(NAMELESS, [[a, true, []], [b, false, []], [c, true, ["FAIL  Contracts"]]]);
  // If it is red there too, only one that passed there and that neither names can have failed twice.
  course(NAMELESS, [[a, true, [LAST]], [b, true, [LAST, ...GOOD]], [c, true, [LAST]]]);
  for (const [one, other] of [[[], GOOD], [GOOD, []], [of("skipped"), []], [[], of("not tried")]]) course(undefined, [[a, true, [LAST, ...one]], [b, true, [LAST, ...GOOD]], [c, true, [LAST, ...other]]]);
  course(undefined, [["x", a], ["y", b], ["x", c]].map(([name, at]) => [at, true, [LAST, `passed  Web  ${name}`]]));
  // Or one without any name, if the step fails there for a known one and lacks none. If nobody knows that one, it can be the same.
  const old = "passed  Rust: the tests  one-tap it_is_older", KNOWN = [LAST, old, ...GOOD];
  course(NAMELESS, [[a, true, KNOWN], [b, true, [old, ...RED]], [c, true, KNOWN]]);
  course(NAMELESS, [[a, true, KNOWN], [b, true, [old, ...RED]], [c, true, [LAST, old]]]);
  for (const [one, other] of [[[LAST, old], [old, ...RED]], [KNOWN, [old, ...RED, "2 of 3 named  Rust: the tests"]], [KNOWN, KNOWN]]) course(undefined, [[a, true, one], [b, true, other], [c, true, one]]);
  // One file plays in Safari's engine too, so its test can have failed there first and then in the other one.
  const [IN_SAFARI, ELSEWHERE] = ["panel", "browser"].map(one => [`FAIL  Browser: test:${one}`, `pass  Browser: test:${one === "panel" ? "browser" : "panel"}`]), BOTH_PASS = ["pass  Browser: test:browser", "pass  Browser: test:panel"];
  for (const [one, other] of [[IN_SAFARI, ELSEWHERE], [ELSEWHERE, IN_SAFARI]]) course(NAMELESS, [[a, true, one], [b, false, BOTH_PASS], [c, true, other]]);
  course(undefined, [a, b, c].map(at => [at, true, IN_SAFARI]));
  course(undefined, [[a, true, [...IN_SAFARI, x]], [b, false, [...BOTH_PASS, x]], [c, true, ["FAIL  Contracts", ...BOTH_PASS]]]);
  // Also of two that are not the first of their break: this one passed in the first, and can have failed in the second and in the last.
  course(NAMELESS, [[a, true, [LAST, ...GOOD]], [b, true, [LAST]], [c, true, [LAST, ...GOOD]], [end, true, [LAST]]]);
  // A page test that only moved is the same one.
  course(undefined, [a, b, c].map((at, nth) => [at, true, ["FAIL  Browser: test:browser", page("quiet").replace("failed", "passed").replace(":2:1", `:${nth + 2}:1`)]]));
  // One with a name passed there too if its step did without all names, and cannot have failed where its step lacks none.
  course(TWICE, [[a, true, RED], [b, true, [FORMAT, "1 of 2 named  Rust: the tests"]], [c, true, RED]]);
  for (const lines of [["1 of 2 named  Contracts"], [...of("skipped"), "passed  Rust: the tests  one-tap it_is_older"]]) course(undefined, [[a, true, RED], [b, true, [FORMAT, ...lines]], [c, true, RED]]);
  course(undefined, [[a, true, [...PART, "passed  Rust: the tests  one-tap it_is_older"]], [b, false, GOOD], [c, "by chance", RED], [c, false, GOOD, HUB]], recordAt(c));
  // What such a run names as failed counts by itself.
  course(undefined, [[a, true, [...PART, ...RED]], [b, true, [...PART, ...RED]]]);
  const on = (is, screen) => page("loud", screen).replace("failed", is);
  course(NAMELESS, [[a, true, ["FAIL  Browser: test:browser", on("passed", "phone")]], [b, false, GOOD], [c, true, [page("loud")]]]);
  course(undefined, [[a, true, ["FAIL  Browser: test:browser", on("passed", "phone"), on("passed", "desktop")]], [b, false, GOOD], [c, true, [page("loud")]]]);
  course(undefined, [[a, true, ["FAIL  Rust: build the tests"]], [b, false, GOOD], [c, true, RED]]);
  course(undefined, [[a, true, [page("quiet")]], [b, false, GOOD], [c, true, [page("quiet")]]]);
  // On the other screen the same test failed by chance.
  course(/^trunk is closed, .*It has not passed on another computer/m, [[c, true, [page("loud"), page("loud", "desktop")]], [c, false, [page("loud", "desktop").replace("failed", "passed")], HUB]], now => now.checks.push({ sha: c, output: { text: '\n\n<!-- again [{"file":"web/tests/browser/loud.spec.ts","name":"a","step":"Browser: test:browser","project":"desktop","is":"held","by":"Linux"}] -->' } }));
  // Two programs with one name: nobody knows whose mark counts.
  git("checkout", "--quiet", "--detach", "origin/trunk");
  const twins = [{ "crates/x/tests/twin.rs": "// Guards nothing\n", "journeys/twin.rs": journey }, { "e.txt": "e\n" }, { "f.txt": "f\n" }, { "g.txt": "g\n" }].map(some => trunk(some));
  pull();
  change(now => Object.assign(clean, { pulls: now.pulls, statuses: now.statuses.filter(one => one.sha === now.pulls[0].headRefOid) }));
  const twin = ["failed  Rust: the tests  twin it_counts_once"];
  course(TWICE, [[twins[0], true, twin], [twins[1], false, GOOD], [twins[2], true, twin], [twins[3], false, GOOD]]);
});

test("a guarding test that really failed closes trunk at once, and anything else after an hour", () => {
  const at = trunk({ "bad.txt": "bad\n", "web/tests/browser/quiet.spec.ts": "// Guards nothing\ntest(\"a\", () => {});\n", "web/tests/browser/loud.spec.ts": "// Guards tap: a tap\ntest(\"a\", () => {});\n" });
  const closes = (tests, minutes = 5) => {
    change(now => now.statuses = []);
    whole(at, "failure", "Red, and real: Something", tests, { minutes });
    pull();
    return /^trunk is red for [^]*only a repair merges/.exec(run("merge", "1").error)?.[0];
  };
  const page = name => `failed  Browser: test:browser  [phone] › tests/browser/${name}.spec.ts:2:1 › a`;
  assert.deepEqual([closes([page("quiet")]), closes(["FAIL  Format"])], [undefined, undefined]);
  for (const tests of [[page("loud")], ["failed  Rust: the tests  one-tap it_counts_once"], []]) assert.match(closes(tests), /Until that is over only a repair merges/);
  assert.match(closes([page("quiet")], 90), /After 60 only a repair merges/);
  // A pass of the same computer at a later commit ends it, if its log says so of this very test.
  assert.match(closes([page("loud")]), /Until/);
  const good = trunk({ "good.txt": "good\n" });
  whole(good, "success", "Passed the whole: 5 tests", TESTS, { minutes: 4 });
  assert.match(run("merge", "1").error, /since then no whole run was green in which it passed/);
  whole(good, "success", "Passed the whole: 5 tests", [...TESTS, page("loud").replace("failed", "passed")], { minutes: 3 });
  works("merge", "1");
});

test("two run the whole of trunk, and neither covers what the other found", () => {
  const begin = git("rev-parse", "origin/trunk"), bad = trunk({ "bad.txt": "bad\n" }), later = trunk({ "more.txt": "more\n" });
  const GOOD = ["success", "Passed the whole: 5 tests"], BAD = ["failure", "Red, and real: Web"], CUT = ["error", "No result: rust:1/5 is missing"];
  pull(undefined, { onto: later });
  const its = hub().statuses;
  /** What was said, the oldest first: where, by whom and what. */
  const ends = (...all) => {
    change(now => Object.assign(now, { statuses: its, pulls: now.pulls.map(one => ({ ...one, state: "OPEN" })) }));
    for (const [at, who, [state, text], minutes] of all) says(at, state, text, { ...who, minutes });
    const { error } = run("merge", "1");
    return /^trunk is red for/.test(error) ? "red" : error ? error : "good";
  };
  for (const [one, other] of [[HUB, {}], [{}, HUB]]) {
    assert.equal(ends([bad, one, BAD, 90], [bad, other, GOOD, 80]), "red", "a pass beside it, at the same commit and later");
    assert.equal(ends([bad, other, GOOD, 95], [bad, one, BAD, 90]), "red", "a pass beside it, and earlier");
    assert.equal(ends([bad, one, BAD, 90], [later, other, GOOD, 80]), "red", "a pass of the other at a later commit");
    assert.equal(ends([bad, other, GOOD, 95], [later, one, BAD, 90]), "red", "a pass of the other at an earlier commit");
    assert.equal(ends([bad, one, BAD, 90], [bad, one, CUT, 80], [later, one, CUT, 70], [later, one, ["pending", "It runs"], 1]), "red", "a run that was cut, and one that still runs");
    assert.equal(ends([bad, one, BAD, 90], [later, one, ["success", GREEN], 80]), "red", "less than the whole");
    assert.equal(ends([bad, one, BAD, 90], [later, one, GOOD, 80]), "good", "its own later pass");
    assert.equal(ends([bad, one, CUT, 90], [bad, other, GOOD, 80]), "good", "a run that was cut found nothing");
  }
  // A repair needs both faults in it, and the one that is red for longer decides about the hour.
  for (const [one, other] of [[HUB, {}], [{}, HUB]]) assert.equal(ends([bad, one, BAD, 90], [later, other, BAD, 5]), "red");
  assert.match(run("status").out, new RegExp(`^trunk is red for \\d+ minutes, since ${bad.slice(0, 7)}: Red, and real: Web\ntrunk is red for \\d+ minutes, since ${later.slice(0, 7)}, on GitHub's computers: Red, and real: Web\n`));
  pull(undefined, { onto: bad });
  refuses(new RegExp(`^#1 does not contain ${later.slice(0, 7)}, where trunk became red`), "merge", "1", "--repairs", "It takes it back");

  const newest = () => /passed everything, also the Mac's part: (\w+)/.exec(run("status").out)?.[1];
  const all = (...some) => {
    change(now => now.statuses = []);
    says(begin, "success", "Passed the Mac's part: 5 tests", { context: "Mac" });
    for (const [who, [state, text]] of some) says(begin, state, text, who);
    return newest();
  };
  assert.deepEqual([all([HUB, GOOD]), all([{}, GOOD], [HUB, CUT])], [begin, begin], "one of both is enough");
  /** The same over three commits, each with the Mac's part. What was said stands as in `ends`. */
  const over = (...some) => {
    change(now => now.statuses = []);
    for (const at of [begin, bad, later]) says(at, "success", "Passed the Mac's part: 5 tests", { context: "Mac" });
    for (const [at, who, [state, text]] of some) says(at, state, text, who);
    return newest();
  };
  for (const [one, other] of [[HUB, {}], [{}, HUB]]) {
    const before = [begin, one, GOOD];
    assert.equal(over(before, [bad, one, BAD], [later, other, GOOD]), begin, "the other is still red since an earlier commit");
    assert.equal(over(before, [bad, one, BAD], [later, one, CUT], [later, other, GOOD]), begin, "also if its last run was cut");
    assert.equal(over(before, [bad, one, BAD], [later, one, ["success", GREEN]], [later, other, GOOD]), begin, "also after less than the whole");
    assert.equal(over(before, [bad, one, BAD], [later, one, GOOD]), later, "its own later pass");
    assert.equal(over([begin, one, BAD], [bad, one, GOOD], [later, other, GOOD]), later, "a red that ended before");
    assert.equal(over(before, [bad, one, ["failure", "Red by chance only: 1 test passed in all tries"]], [later, other, GOOD]), later, "only by chance, and earlier");
  }
  assert.deepEqual([all(), all([HUB, CUT]), all([HUB, GOOD], [{}, BAD]), all([{}, GOOD], [HUB, BAD]), all([{}, GOOD], [HUB, ["failure", "Red by chance only: 1 test passed in all tries"]])], Array(5).fill(undefined));
});

test("it judges only by the scripts of trunk, and says so if GitHub did not merge", () => {
  pull();
  write(join(repo, "scripts/strict.mjs"), readFileSync(join(repo, "scripts/strict.mjs"), "utf8").replace('"data", "rights", "start"', '"data", "rights", "start" '));
  refuses(/^The scripts of this copy are not those of trunk\./);
  git("checkout", "--quiet", ".");
  change(now => now.isBusy = true);
  refuses(/^GitHub took the order, but #1 is not merged yet/);
});

test("status says how trunk stands and what is in the way of each pull request", () => {
  const good = git("rev-parse", "origin/trunk");
  pull({ ...DATA, "shared.txt": "mine\n" });
  assert.match(works("status"), /^Nobody knows whether trunk is red.*\ntrunk is not red\.\nNone of the last 50 commits of trunk has passed everything/);
  says(good, "success", "Passed the whole: 5 tests", { minutes: 300 });
  assert.match(works("status"), /^None of the last 50/m, "without the Mac's part");
  says(good, "success", "Passed the Mac's part: 5 tests", { context: "Mac" });
  whole(trunk({ "shared.txt": "theirs\n" }), "failure", "Red, and real: Format", ["FAIL  Format"], { minutes: 7 });
  const out = works("status");
  assert.match(out, new RegExp(`^trunk is red for [67] minutes, .*\\nThe newest commit of trunk that passed everything, also the Mac's part: ${good}\\n`));
  assert.match(out, /^#1 Part\n {2}\w{7}: Passed the quick check: .*\n {2}strict: data\n {2}conflicts with trunk in shared\.txt$/m);
});

test("status begins with a red Mac's part of trunk until a later commit has passed it", () => {
  const first = git("rev-parse", "origin/trunk"), ofMac = (at, state, words) => says(at, state, words, { context: "Mac" });
  says(first, "success", "Passed the whole: 5 tests");
  ofMac(first, "failure", "Failed: process a_guard and 2 more");
  ofMac(first, "success", "Passed the Mac's part: 5 tests");
  const red = new RegExp(`^trunk IS RED ON A MAC since ${first.slice(0, 7)} or before: Failed: process a_guard and 2 more\\nThat stops no merge by itself\\. If one of these tests guards something, let nothing merge but its repair\\.\\n\\n`);
  assert.match(works("status"), red);
  assert.match(works("status"), /^None of the last 50/m, "a second run made nothing green");
  // One that waits or broke says nothing.
  const next = trunk({ "b.txt": "b\n" });
  ofMac(next, "error", "No result: the disk was full");
  ofMac(next, "pending", "The Mac's part runs");
  assert.match(works("status"), red);
  ofMac(next, "success", "Passed the Mac's part: 5 tests");
  assert.doesNotMatch(works("status"), /ON A MAC/);
});

test("it says which line it read as which area, and how to say only no", () => {
  const TAKEN = "**Strict:** no. What may start, who may do what and how data is kept are unchanged", url = "https://example.test/1#c", WAY = 'Each area that such a line names counts, also behind a "no"';
  const head = pull(undefined, { isRead: false }), its = () => works("status", "1");
  review(head, { strict: TAKEN, more: { url } });
  const read = `"${TAKEN}" in ${url} counts as data and start. ${WAY}`;
  assert(its().includes(`\n  strict: data, start\n    ${read.replace(` ${WAY}`, `\n    ${WAY}`)}`), its());
  assert(!/^trunk|^None of/m.test(its()), "asked for one it says nothing of trunk");
  assert(works("status").includes(`${url} counts as data and start.`));
  refuses(/did not run all that guards data and start\. .* counts as data and start\. Each area that such a line names counts/);
  says(head, "success", STRICT.replace("data", "data, start"));
  refuses(/has no strict review, .* counts as data and start\. Each area that such a line names counts/);
  review(head, { kind: "Strict review", strict: "Strict: data" });
  const { error } = run("merge", "1");
  assert.match(error, /and no Mac ran its part at \w{7}\. "\*\*Strict:.* counts as data and start\. Each area that such a line names counts.* To play it: .* mac 1 --at-github, or on a Mac without the last word$/m);
  assert(!error.includes('"Strict: data"'), "what is plain");
  change(now => now.pulls[0].comments.pop());
  // Written as it says, it is a change like any other.
  edit(one => one.comments[0].body = one.comments[0].body.replace(TAKEN, "Strict: no\n\nWhat may start and how data is kept are unchanged."));
  assert(!/strict|counts/.test(its()), its());
  works("merge", "1");
});

test("a line that says only its areas is told without a way out, and not if the files say the same", () => {
  let head = pull(undefined, { body: "Strict: rights\n" });
  assert.match(works("status", "1"), /\n {2}strict: rights\n {4}"Strict: rights" in its text counts as rights\.\n$/);
  assert.doesNotMatch(run("merge", "1").error, /counts/);
  head = pull(DATA, { isRead: false });
  review(head, { strict: "Strict: data" });
  review(head, { strict: "Strict: no, and data is as it was" });
  review(head, { strict: "Strict: no, nothing else changes" });
  assert.match(works("status", "1"), /\n {2}strict: data\n$/);
  // For the Mac's part only a line counts that brings `start`, and which the files do not ask for anyway.
  says(head, "success", STRICT.replace("data", "data, rights, start"));
  review(head, { kind: "Strict review", strict: "Strict: start" });
  review(head, { strict: "Strict: no, except rights" });
  assert.match(run("merge", "1").error, /no Mac ran its part at \w{7}\. To play it: .* mac 1 --at-github, or on a Mac without the last word$/m);
  head = pull({ "crates/host/src/orchard/runs.rs": "fn a() {}\n" }, { isRead: false, comments: [], check: STRICT.replace("data", "rights, start") });
  review(head, { kind: "Strict review", strict: "Strict: no, rights and start are as before" });
  assert.match(works("status", "1"), /as before" in a review at GitHub counts as rights and start\./);
  assert.match(run("merge", "1").error, /no Mac ran its part at \w{7}\. To play it: .* mac 1 --at-github, or on a Mac without the last word$/m, "the files ask for that anyway");
  pull({ "scripts/check.mjs": "void 0;\n" }, { isRead: false, body: "Strict: rights\n", comments: [] });
  assert.match(works("status", "1"), /\n {2}strict: rights\n {4}"Strict: rights" in its text counts as rights\.\n$/, "its guards run only for this line");
});

test("what is quoted steers no terminal, comes once, floods nothing, and is of somebody who may write here", () => {
  const head = pull(DATA, { isRead: false, title: "Part \u009b2K" }), stranger = { authorAssociation: "NONE" };
  review(head, { strict: "Strict: start", more: stranger });
  assert.match(works("status", "1"), /^#1 Part \\u\{9b\}2K$[^]*\n {2}strict: data\n$/m);
  const body = `Strict: no, \u001b[2J\u009b1A\u202eexcept rights${"!".repeat(300)}`;
  for (const at of [2, 1]) edit(one => one.reviews.push({ authorAssociation: "OWNER", submittedAt: ago(at), state: "COMMENTED", body }));
  const said = works("status", "1");
  assert.match(said, /\n {2}strict: data, rights\n {4}"Strict: no, \\u\{1b\}\[2J\\u\{9b\}1A\\u\{202e\}except rights!+…" in a review at GitHub counts as rights\.\n {4}Each area /);
  assert.doesNotMatch(said.replaceAll("\n", ""), /\p{C}/u);
  edit(one => one.body = Array.from({ length: 50 }, (_, at) => `Strict: rights ${at} x`).join("\n"));
  assert.match(works("status", "1"), /( {4}"Strict: rights \d x" in its text counts as data, rights and start\.\n){5} {4}There are 46 more such lines\.\n {4}Each area /);
});

test("status of one that is not open says so", () => {
  pull();
  assert.match(run("status", "7").error, /^#7 is no open pull request into trunk\.$/m);
  pull(undefined, { baseRefName: "other" });
  assert.match(run("status", "1").error, /^#1 is no open pull request into trunk\.$/m);
  assert.match(run("status", "7").error, /^#7 is no open pull request into trunk\.$/m);
  assert.match(run("status", "x").error, /^Name the number of a pull request, or none for all\.$/m);
});

const MACS = (is = "pass") => `\n== Rust: the Mac's part: x\ntest result: ok. 5 passed; 0 failed; 1 ignored; 0 measured\n\n${is}   60.0 s  Rust: the Mac's part\n\nWhat ran: the Mac's part, 1320.0 s:\n${is.padEnd(7)}${is === "not run" ? "          " : "    60.0 s"}  Rust: the Mac's part\n`;
/** Stand-ins for the lock and for check.mjs, which only a Mac has like that. */
function macSays(text, more = "") {
  program("lockf", '#!/bin/sh\nshift 2\nexec "$@"\n');
  write(join(root, "said"), text);
  program("mise", `#!/bin/sh\necho "$CARGO_TARGET_DIR $*" >> "${root}/asked"\ncase "$*" in *check.mjs*) cat "${root}/said"; ${more} ;; esac\n`);
}
const ofMac = sha => hub().statuses.filter(one => one.sha === sha && one.context === "Mac").map(one => `${one.state} ${one.description}`);

test("the Mac's part runs on exactly the last commit, and only a whole pass is one, also on a Mac", () => {
  const head = pull();
  macSays(MACS());
  assert.match(works("mac", "1"), /^Passed the Mac's part: 5 tests, 1 skipped, in 22 min$/m);
  assert.deepEqual(ofMac(head), ["success Passed the Mac's part: 5 tests, 1 skipped, in 22 min", "pending The Mac's part runs, or waits for its turn"]);
  const folder = join(home, ".cache/orchard/mac");
  assert.match(readFileSync(join(root, "asked"), "utf8"), new RegExp(`^${folder}/target exec -- node scripts/check\\.mjs --mac --verbose$`, "m"));
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: folder, encoding: "utf8" }).trim(), head);
  const clean = hub(), NONE = (code) => `error No result: it ended with ${code}, and no step says why`;
  for (const [text, more, says_] of [[MACS("FAIL"), "exit 1", "failure Failed: Rust: the Mac's part"], [MACS("once"), "", "failure Failed: Rust: the Mac's part"], [MACS("not run"), "", NONE(0)], [MACS(), "exit 3", NONE(3)], ["", "", NONE(0)],
    [MACS().replace("What ran: the Mac's part", "What ran: the quick check"), "", NONE(0)], [MACS().replace("5 passed", "0 passed"), "", NONE(0)], [MACS().replace("0 failed", "1 failed"), "", "failure Failed: 1 of its tests, and no step says which"], [MACS(), "echo x > new.txt", "error No result: somebody changed files in ~/.cache/orchard/mac"]]) {
    macSays(text, more);
    const { code, error } = run("mac", "1");
    assert.equal(code, 1);
    assert.equal(ofMac(head)[0], says_);
    assert.match(error, says_.startsWith("error") ? /\. It may run again at the same commit\.$/m : /^What helps is a new commit with the repair, and not another run of this one\.$/m);
    write(join(root, "hub.json"), JSON.stringify(clean));
    rmSync(join(folder, "new.txt"), { force: true });
  }
  // The copy stays, and takes what trunk has now.
  const now = trunk({ "b.txt": "b\n" });
  macSays(MACS());
  works("mac", "trunk");
  assert.match(ofMac(now)[0], /^success /);
  assert.match(run("mac", "x").error, /^Name the number/);
});

test("a Mac's part that is red names its tests, and does not run again at that commit, also on a Mac", () => {
  const head = pull(), red = (...names) => MACS("FAIL").replace("test result: ok", `The longest: 1 s\n\nfailures:\n${names.map(name => `    ${name}\n`).join("")}\ntest result: ok`), clean = hub();
  const says_ = (text) => {
    write(join(root, "hub.json"), JSON.stringify(clean));
    macSays(text, "exit 1");
    assert.equal(run("mac", "1").code, 1);
    return ofMac(head)[0];
  };
  assert.equal(says_(red("process a_guard", "locks b")), "failure Failed: process a_guard, locks b");
  const asked = readFileSync(join(root, "asked"), "utf8"), all = ofMac(head);
  assert.match(run("mac", "1").error, /^The Mac's part of \w{7} is red\. Failed: process a_guard, locks b\nWhat helps is a new commit with the repair, and not another run of this one\.$/m);
  assert.deepEqual([readFileSync(join(root, "asked"), "utf8"), ofMac(head)], [asked, all], "nothing ran, and nothing was said");
  const many = says_(red(...Array.from({ length: 30 }, (_, at) => `process test_number_${at}`)));
  assert.match(many, /^failure Failed: process test_number_0, .* and \d+ more$/);
  assert.equal(many.match(/test_number/g).length + Number(/(\d+) more$/.exec(many)[1]), 30);
  assert.match(says_(red("process " + "x".repeat(200), "locks b")), /^failure Failed: process x+… and 1 more$/);
});

test("a full disk is no result, and a test that only plays one and fails is red, also on a Mac", () => {
  const head = pull(), before = hub(), text = MACS("FAIL").replace("test result: ok", "error: No space left on device (os error 28)\ntest result: ok");
  for (const [free, text_, says_] of [[0, text, "error No result: the disk was full"], [2 ** 31, text, "failure Failed: Rust: the Mac's part"], [0, MACS("FAIL"), "failure Failed: Rust: the Mac's part"]]) {
    write(join(root, "hub.json"), JSON.stringify(before));
    macSays(text_, "exit 1");
    const room = `data:text/javascript,import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module"; fs.statfsSync = () => ({ bavail: ${free}, bsize: 1 }); syncBuiltinESMExports();`;
    assert.equal(spawnSync(process.execPath, [...AS_A_MAC, "--import", room, "scripts/merge.mjs", "mac", "1"], { cwd: repo, env: env() }).status, 1);
    assert.equal(ofMac(head)[0], says_);
  }
});

/** A step of check.mjs that ended, as it says it at once, and the table that stands only at the end of a whole run. */
const stepOf = (name, said, is = "FAIL") => `\n== ${name}: x\n${said}\n${is}   60.0 s  ${name}\n`;
const RUST = (...names) => `The longest: 1 s\n\nfailures:\n${names.map(name => `    ${name}\n`).join("")}\ntest result: FAILED. 1 passed; ${names.length} failed; 0 ignored; 0 measured`;
const tableOf = (...names) => `\nWhat ran: the Mac's part, 60.0 s:\n${names.map(name => `FAIL       60.0 s  ${name}\n`).join("")}`;
/** What check.mjs says of its tries after a failure. */
const TRIES = "\n== Again: crates/a.rs a_guard: x\nIt ended with 101.\nFAIL    2.0 s  Again, 0 of 5 times: crates/a.rs a_guard\n\n== Its file: tests/a.test.ts: x\nwrong\nFAIL    2.0 s  Its whole file in one process: web/tests/a.test.ts\n";
/** The end of rust-tests.mjs if a signal came while a test ran. */
const CUT = "     Running tests/a.rs (target/a)\ntest still_ran ... FAILED\n---- process still_ran stdout ----\nIt still ran after 2.0 s, when SIGTERM came.\n\nThe longest: process still_ran 2.0 s\n\nSIGTERM stopped this. 1 never began. These still ran:\n    process still_ran\n\ntest result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 2.00s";
/** What `mac` makes of each of these, all at the same commit, which nothing of the one before reaches. */
function endsAs(head, cases, { free = 2 ** 31, folder = join(home, ".cache/orchard/mac") } = {}) {
  const before = hub(), room = `data:text/javascript,import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module"; fs.statfsSync = () => ({ bavail: ${free}, bsize: 1 }); syncBuiltinESMExports();`;
  for (const [text, more, words] of cases) {
    macSays(text, more);
    assert.equal(spawnSync(process.execPath, [...AS_A_MAC, "--import", room, "scripts/merge.mjs", "mac", "1"], { cwd: repo, env: env() }).status, 1);
    assert.equal(ofMac(head)[0], words);
    write(join(root, "hub.json"), JSON.stringify(before));
    rmSync(join(folder, "new.txt"), { force: true });
  }
}

test("a test that failed by its name counts whatever ended the run afterwards, also on a Mac", () => {
  const RED = "failure Failed: process a_guard", part = stepOf("Rust: the Mac's part", RUST("process a_guard"));
  endsAs(pull(), [
    [part, "exit 137", RED],
    [part, "exit 143", RED],
    [part + tableOf("Rust: the Mac's part"), "echo x > new.txt; exit 1", RED],
    ["So far: Rust: the Mac's part failed, first with process a_guard. The rest still runs.\n", "exit 137", RED],
    // Another step ended before the signal, or its own did by it and had no time for its list.
    [`So far: Rust: the Mac's part failed, first with process a_guard. The rest still runs.\n${stepOf("Lint", "x.js: wrong")}`, "exit 137", RED],
    [stepOf("Rust: the Mac's part", "Failed just now: process a_guard"), "exit 137", RED],
    [part + TRIES, "exit 1", RED],
  ]);
});

test("a run that only broke is no result, and may run again, also on a Mac", () => {
  const head = pull(), build = "Rust: build the Mac's part", cargo = "error: failed to download from `https://index.crates.io/x`";
  endsAs(head, [
    [stepOf("Rust: the Mac's part", "running 5 tests") + tableOf("Rust: the Mac's part"), "exit 143", "error No result: a signal ended it with 143"],
    [stepOf("Rust: the Mac's part", CUT), "exit 143", "error No result: a signal ended it with 143"],
    [stepOf(build, "warning: spurious network error (3 tries remaining): [6] Could not resolve host: index.crates.io\nerror[E0308]: mismatched types") + tableOf(build), "exit 1", `failure Failed: ${build}`],
    [stepOf(build, cargo) + tableOf(build), "exit 1", "error No result: something did not arrive over the network"],
    [stepOf(build, "error[E0308]: mismatched types") + tableOf(build), "exit 1", `failure Failed: ${build}`],
    [stepOf(build, cargo) + stepOf("Rust: the Mac's part", RUST("process a_guard")) + tableOf(build, "Rust: the Mac's part"), "exit 1", "failure Failed: process a_guard"],
    [stepOf("Rust: the Mac's part", RUST("process a_guard")), "git -c user.name=A -c user.email=a@example.com commit --quiet --allow-empty -m Other; exit 1", "error No result: somebody took ~/.cache/orchard/mac to another commit"],
  ]);
});

test("one step without room on the disk excuses no other, also on a Mac", () => {
  const full = "error: No space left on device (os error 28)", build = "Rust: build the Mac's part";
  endsAs(pull(), [
    [stepOf(build, full) + tableOf(build), "exit 1", "error No result: the disk was full"],
    [stepOf("Rust: a", `${full}\n${RUST("a b")}`) + tableOf("Rust: a"), "exit 1", "error No result: the disk was full"],
    [stepOf("Rust: a", `${full}\n${RUST("a b")}`) + TRIES + tableOf("Rust: a"), "exit 1", "error No result: the disk was full"],
    [stepOf(build, full) + stepOf("Rust: a", RUST("a b")) + tableOf(build, "Rust: a"), "exit 1", "failure Failed: a b"],
  ], { free: 0 });
});

test("whoever stops the Mac's part after a test failed leaves it red, also on a Mac", async () => {
  const head = pull();
  macSays(stepOf("Rust: the Mac's part", RUST("process a_guard")), `echo begun > "${root}/begun"; sleep 30`);
  const child = spawn(process.execPath, [...AS_A_MAC, "scripts/merge.mjs", "mac", "1"], { cwd: repo, env: env(), stdio: "ignore" }), ends = new Promise(done => child.on("close", done));
  while (!existsSync(join(root, "begun"))) await new Promise(done => setTimeout(done, 20));
  child.kill("SIGINT");
  assert.equal(await ends, 1);
  assert.equal(ofMac(head)[0], "failure Failed: process a_guard");
});

test("no path of a computer comes into a status, also on a Mac", () => {
  endsAs(pull(), [
    [stepOf("Runners", `ERROR: cannot open ${home}/some-project/x`) + tableOf("Runners"), "exit 1", "failure Failed: Runners"],
    [stepOf("Runners", "ERROR: cannot open /Users/somebody/x\nFAIL: test_a (cases.RunnerCases.test_a)") + tableOf("Runners"), "exit 1", "failure Failed: Runners, test_a (cases.RunnerCases.test_a)"],
  ]);
});

test("a red Mac's part also stops a change that needs none", () => {
  const head = pull();
  says(head, "failure", "Failed: process a_guard", { context: "Mac" });
  says(head, "success", "Passed the Mac's part: 5 tests", { context: "Mac" });
  refuses(/^#1 is red on a Mac, because the Mac's part did not pass at \w{7}: Failed: process a_guard\. What helps is a new commit/m);
  assert.match(run("merge", "1").error, /red on a Mac/);
  change(now => now.statuses = now.statuses.filter(one => one.context !== "Mac"));
  says(head, "error", "No result: the disk was full", { context: "Mac" });
  works("merge", "1");
});

test("a red Mac's part from before trunk was merged in stops the merge until a later commit passed, whatever else is unknown", () => {
  const red = pull(), head = merged(red, trunk({ "b.txt": "b\n" })), ofMac = (at, state, words) => says(at, state, words, { context: "Mac" });
  ofMac(red, "failure", "Failed: process a_guard");
  const before = hub();
  for (const how of [() => {}, () => ofMac(head, "error", "No result: somebody stopped it"), () => edit(one => one.pushedOver = true), () => change(now => now.isSilent = ["graphql"])]) {
    how();
    refuses(new RegExp(`is red on a Mac, because the Mac's part did not pass at ${red.slice(0, 7)}: Failed: process a_guard`));
    write(join(root, "hub.json"), JSON.stringify(before));
  }
  ofMac(head, "success", "Passed the Mac's part: 5 tests");
  works("merge", "1");
});

test("a red Mac's part at any commit of a change stops the merge until a later one passed, whatever came after it", () => {
  const ofMac = (at, state, words) => says(at, state, words, { context: "Mac" }), PASSED = "Passed the Mac's part: 5 tests", onTrunk = trunk({ "b.txt": "b\n" });
  // One of trunk is none of the change.
  ofMac(onTrunk, "failure", "Failed: process of_trunk");
  pull();
  const fresh = hub();
  works("merge", "1");
  write(join(root, "hub.json"), JSON.stringify(fresh));
  const red = pull(), isRed = new RegExp(`^#1 is red on a Mac, because the Mac's part did not pass at ${red.slice(0, 7)}: Failed: process a_guard\\. Only a pass at a later commit takes that back\\. To play it: node scripts/merge\\.mjs mac 1 --at-github, or on a Mac without the last word$`, "m");
  ofMac(red, "failure", "Failed: process a_guard");
  const later = pull({ "c.txt": "c\n" }, { onto: red }), last = pull({}, { onto: later });
  refuses(isRed);
  assert.match(works("status", "1"), new RegExp(`\\n  red on a Mac at ${red.slice(0, 7)}: Failed: process a_guard`));
  // Trunk as the first parent, and the change as the second. Then the same with a part of the change that passed, which has nothing of the red one.
  const beside = commit({ "d.txt": "d\n" }, { onto: "origin/trunk", branch: "beside" });
  ofMac(beside, "success", PASSED);
  for (const [one, other] of [["origin/trunk", last], [beside, last], [last, beside]]) {
    git("checkout", "--quiet", "--detach", one);
    git("merge", "--quiet", "--no-ff", "-m", "Both", other);
    pull({}, { onto: git("rev-parse", "HEAD") });
    refuses(isRed);
  }
  // A pass before it says nothing of it, and one after it does, also with more commits on top.
  pull({}, { onto: last });
  ofMac(git("rev-parse", `${red}^`), "success", PASSED);
  refuses(isRed);
  ofMac(later, "success", PASSED);
  works("merge", "1");
});

test("a red Mac's part that somebody pushed over stops the merge until the last commit passed, and so does one that GitHub cannot show", () => {
  const ofMac = (at, state, words) => says(at, state, words, { context: "Mac" }), PASSED = "Passed the Mac's part: 5 tests", UNKNOWN = /^Somebody took commits out of #1, or GitHub does not answer whether they did, .* a pass at \w{7} does\. To play it: node scripts\/merge\.mjs mac 1 --at-github, or on a Mac without the last word$/m;
  const red = pull(), gone = pull({ "c.txt": "c\n" }, { onto: red }), head = pull({ "a.txt": "again\n" });
  edit(one => one.pushedOver = [gone]);
  const quiet = hub(), back = () => write(join(root, "hub.json"), JSON.stringify(quiet));
  works("merge", "1");
  for (const at of [red, gone]) {
    back();
    ofMac(at, "failure", "Failed: process a_guard");
    refuses(new RegExp(`^#1 is red on a Mac, because the Mac's part did not pass at ${at.slice(0, 7)}: Failed: process a_guard`));
    ofMac(head, "success", PASSED);
    works("merge", "1");
  }
  back();
  ofMac(red, "failure", "Failed: process a_guard");
  ofMac(gone, "success", PASSED);
  works("merge", "1");
  for (const how of [one => one.pushedOver = true, one => one.hasMore = true, one => one.pushedOver = [gone, "f".repeat(40)]]) {
    back();
    edit(how);
    refuses(UNKNOWN);
    ofMac(head, "success", PASSED);
    works("merge", "1");
  }
  back();
  change(now => now.isSilent = ["graphql"]);
  refuses(UNKNOWN);
});

test("nobody's code runs or merges here who may not write here, and nothing of it is fetched, also on a Mac", () => {
  const head = pull(), before = hub(), fetched = join(repo, ".git/FETCH_HEAD"), OTHER = /^#1 comes from .+, so its code neither runs nor merges here\. /, WHO = /^#1 was opened by .+, and GitHub does not say that they may write here, so its code neither runs nor merges here\.$/m;
  macSays(MACS());
  const asked = (how, more = {}) => now => Object.assign(now, more, { pulls: [{ ...now.pulls[0], asked: how }] });
  for (const [how, why] of [
    [asked({ head: { repo: { id: 8, full_name: "stranger/some" } } }), /^#1 comes from stranger\/some, /],
    // Somebody deleted it, or it has the same name.
    [asked({ head: { repo: null } }), /^#1 comes from a repository that GitHub does not name, /],
    [asked({ head: { repo: { id: 8, full_name: "somebody/some" } } }), OTHER],
    [asked({ head: { repo: {} }, base: { repo: {} } }), OTHER],
    [asked({ base: { repo: null } }), OTHER],
    [asked({ user: { login: "stranger" } }), WHO],
    [asked({ user: { login: "reader" } }, { may: { reader: "read" } }), WHO],
    [asked({ user: null }), /^#1 was opened by somebody whom GitHub does not name, /],
    [now => now.isSilent = ["/collaborators/"], WHO],
    [now => now.isSilent = ["/pulls/"], /^#1 is not known: GitHub does not say what it is\.$/m],
    [asked({ state: null }), /^#1 is not known: /],
    [asked({ head: { sha: null } }), /^GitHub does not say which commit #1 is at\.$/m],
  ]) {
    change(how);
    for (const what of ["mac", "merge"]) {
      rmSync(fetched, { force: true });
      refuses(why, what, "1");
      assert(!existsSync(fetched), `${what} fetched it all the same`);
    }
    write(join(root, "hub.json"), JSON.stringify(before));
  }
  edit(one => one.state = "MERGED");
  assert.match(run("mac", "1").error, /^#1 is not open\.$/m);
  assert.deepEqual([ofMac(head), existsSync(join(root, "asked"))], [[], false], "nothing ran, and nothing says so");
  // Whoever may do more than write may do this too.
  edit(one => one.state = "OPEN");
  change(now => now.may.somebody = "admin");
  works("mac", "1");
  works("merge", "1");
});

test("a Mac also runs an older state of main and says so exactly there, and no commit that main never was at, also on a Mac", () => {
  const old = trunk({ "a.txt": "a\n" }), inner = commit({ "b.txt": "b\n" }, { onto: old, branch: "part" }), end = commit({ "b.txt": "c\n" }, { onto: inner, branch: "part" });
  git("checkout", "--quiet", "--detach", old);
  git("merge", "--quiet", "--no-ff", "-m", "Merge", end);
  git("push", "--quiet", "origin", "HEAD:refs/heads/trunk");
  const merged = git("rev-parse", "HEAD"), head = pull({ "d.txt": "d\n" }, { onto: merged }), fetched = join(repo, ".git/FETCH_HEAD");
  // A copy that does not know yet what came since.
  const forget = () => git("update-ref", "refs/remotes/origin/trunk", old);
  forget();
  macSays(MACS());
  const before = hub().statuses;
  for (const never of [inner, end, head, "0".repeat(40), "1".repeat(40)]) {
    rmSync(fetched, { force: true });
    assert.match(run("mac", never).error, new RegExp(`^trunk was never at ${never.slice(0, 7)}, so a Mac does not run it\\.`, "m"));
    assert.doesNotMatch(existsSync(fetched) ? readFileSync(fetched, "utf8") : "", new RegExp(never), "it is not even fetched");
  }
  assert.match(run("mac", old.slice(0, 39)).error, /^Name the number of a pull request, trunk, or the whole ID of a commit of trunk\.$/m);
  assert.deepEqual([hub().statuses, existsSync(join(root, "asked"))], [before, false], "nothing ran, and nothing says so");
  assert.match(works("mac", old), new RegExp(`^trunk was at ${old.slice(0, 7)}\\. [^]*^Passed the Mac's part: 5 tests`, "m"));
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: join(home, ".cache/orchard/mac"), encoding: "utf8" }).trim(), old);
  assert.deepEqual([old, merged, head].map(at => ofMac(at).length), [2, 0, 0], "only this commit says what ran there");
  forget();
  assert.match(works("mac", merged), /^trunk was at /);
  // The same rule as for any other: one that is red stays red.
  says(old, "failure", "Failed: process a_guard", { context: "Mac" });
  assert.match(run("mac", old).error, /^The Mac's part of \w{7} is red\. Failed: process a_guard$/m);
});

test("no tag and no branch can stand in for what GitHub has as trunk, also on a Mac", () => {
  const begin = git("rev-parse", "origin/trunk"), head = pull(DATA), last = trunk({ "b.txt": "b\n" });
  macSays(MACS());
  // Git takes both before the short name of what GitHub has, and brings such a tag along once it has its commit.
  for (const [make, take] of [[["push", "--quiet", "origin", `${head}:refs/tags/origin/trunk`], ["push", "--quiet", "origin", ":refs/tags/origin/trunk"]], [["update-ref", "refs/heads/origin/trunk", head], ["update-ref", "-d", "refs/heads/origin/trunk"]]]) {
    git(...make);
    git("update-ref", "refs/remotes/origin/trunk", begin);
    // With the change itself as trunk nothing of it would be new, so nothing would be strict.
    refuses(/^#1 is strict, and its check did not run all that guards data\./);
    assert.match(run("mac", head).error, /^trunk was never at /m);
    assert.match(works("status"), /^ {2}strict: data$/m);
    assert.equal(git("rev-parse", "refs/remotes/origin/trunk"), last);
    if (make[0] === "push") assert.equal(git("rev-parse", "refs/tags/origin/trunk"), head, "the tag came along");
    git(...take);
    spawnSync("git", ["tag", "-d", "origin/trunk"], { cwd: repo });
  }
  assert.equal(existsSync(join(root, "asked")), false, "nothing ran");
  // `ls-remote` also names a branch that only ends like the one it was asked for, and this one comes first.
  git("push", "--quiet", "origin", `${head}:refs/heads/a/refs/heads/trunk`, `${head}:refs/heads/a/refs/heads/gone`);
  assert.match(works("mac", "trunk"), new RegExp(`^trunk is at ${last.slice(0, 7)}\\.`, "m"));
  assert.deepEqual([head, last].map(at => ofMac(at).length), [0, 2]);
  edit(one => one.headRefName = "gone");
  refuses(/^gone has moved on from /);
});

test("the commit that runs or merges is the one that GitHub named with its origin, also on a Mac", () => {
  const head = pull(), other = git("rev-parse", "origin/trunk");
  macSays(MACS());
  edit(one => one.asked = { head: { sha: other } });
  refuses(/^part has moved on from /);
  works("mac", "1");
  assert.deepEqual([ofMac(head).length, ofMac(other).length], [0, 2]);
});

test("a check gets only what it needs of the environment, so nothing with which it could be somebody, also on a Mac", () => {
  pull();
  macSays(MACS(), `/usr/bin/env > "${root}/env"`);
  const secret = Object.fromEntries(["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "MISE_GITHUB_TOKEN", "NPM_TOKEN", "SSH_AUTH_SOCK", "CLAUDE_CODE_MESSAGING_TOKEN", "ORCHARD_HOST", "SOMETHING_NEW"].map(name => [name, "secret"]));
  const kept = { USER: "somebody", TMPDIR: root, CARGO_HOME: "/its/cargo", RUST_TEST_THREADS: "2" };
  const { status, stderr } = spawnSync(process.execPath, [...AS_A_MAC, "scripts/merge.mjs", "mac", "1"], { cwd: repo, env: { ...env(), ...secret, ...kept }, encoding: "utf8" });
  assert.equal(status, 0, stderr);
  const got = Object.fromEntries(readFileSync(join(root, "env"), "utf8").trim().split("\n").map(line => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  assert.deepEqual(Object.keys(secret).filter(name => name in got), []);
  assert(!Object.values(got).includes("secret"));
  assert.deepEqual(Object.fromEntries(Object.keys(kept).map(name => [name, got[name]])), kept);
  assert.deepEqual([got.HOME, got.CARGO_TARGET_DIR], [home, join(home, ".cache/orchard/mac/target")]);
});

test("a Mac's part that somebody stops has no result, also on a Mac", async () => {
  const head = pull();
  macSays(MACS(), `echo begun > "${root}/begun"; sleep 30`);
  const child = spawn(process.execPath, [...AS_A_MAC, "scripts/merge.mjs", "mac", "1"], { cwd: repo, env: env(), stdio: "ignore" }), ends = new Promise(done => child.on("close", done));
  while (!existsSync(join(root, "begun"))) await new Promise(done => setTimeout(done, 20));
  child.kill("SIGTERM");
  assert.equal(await ends, 1);
  assert.equal(ofMac(head)[0], "error No result: somebody stopped it");
});

test("each test here that plays the Mac's part runs on a Mac too", () => {
  const all = readFileSync(fileURLToPath(import.meta.url), "utf8").split(/^(?=test\()/m).slice(1).filter(text => /["]mac["]/.test(text.replace(/^test\(".*?", /, "")));
  const without = all.map(text => /^test\("(.*?)", /.exec(text)[1]).filter(name => !ALSO_ON_A_MAC.test(name));
  assert(all.length > 5);
  assert.deepEqual(without, ["only a Mac runs that part"], "and that one is only for Linux");
});

test("only a Mac runs that part", { skip: process.platform === "darwin" && "This is one" }, () => {
  const { status, stderr } = spawnSync(process.execPath, ["scripts/merge.mjs", "mac", "1"], { cwd: repo, env: env(), encoding: "utf8" });
  assert.deepEqual([status, stderr], [1, "Only a Mac can run the Mac's part. With --at-github one of GitHub's does.\n"]);
});

/** From a computer that is no Mac, unless this is one. */
function atGitHub(...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["scripts/merge.mjs", "mac", ...args, "--at-github"], { cwd: repo, env: env(), encoding: "utf8" });
  return { code: status, out: stdout, error: stderr };
}
test("GitHub's Macs are asked for exactly the last commit, once, and only for what may run here, also on a Mac", () => {
  const head = pull(), titles = () => hub().runs.map(one => one.display_title), clean = hub();
  assert.match(atGitHub("1").out, new RegExp(`^GitHub's Macs play ${head.slice(0, 7)}: https://example\\.test/actions/runs/100\\n.*node scripts/wait\\.mjs run 100$`, "m"));
  assert.deepEqual([titles(), ofMac(head)], [[`The Mac's part of ${head}`], ["pending The Mac's part runs on GitHub's Macs, or waits for one"]]);
  assert.equal(existsSync(join(home, ".cache/orchard/mac")), false, "nothing of it is brought here");
  assert.match(atGitHub("1").error, /^GitHub's Macs already play \w{7}: https:\/\/example\.test\/actions\/runs\/100$/m);
  // One that ended is no reason to wait, and neither is one of another commit.
  change(now => now.runs[0].status = "completed");
  assert.equal(atGitHub("1").code, 0);
  const now = trunk({ "b.txt": "b\n" });
  assert.equal(atGitHub("trunk").code, 0);
  assert.equal(titles().at(-1), `The Mac's part of ${now}`);
  assert.equal(atGitHub(now).code, 1, "it plays already");
  // A red one stays red here too.
  write(join(root, "hub.json"), JSON.stringify(clean));
  says(head, "failure", "Failed: process a_guard, on GitHub's Macs", { context: "Mac" });
  assert.match(atGitHub("1").error, /^The Mac's part of \w{7} is red\. Failed: process a_guard, on GitHub's Macs\nWhat helps is a new commit/m);
  write(join(root, "hub.json"), JSON.stringify(clean));
  assert.match(atGitHub(head).error, /^trunk was never at /m);
  edit(one => one.asked = { head: { repo: { id: 8, full_name: "stranger/some" } } });
  assert.match(atGitHub("1").error, /^#1 comes from stranger\/some, /m);
  assert.match(run("mac", "1", "--somewhere").error, /^After the number, .* only --at-github can stand\.$/m);
  assert.match(run("mac", "1", "--at-github", "2").error, /^After the number, /m);
  assert.deepEqual([titles(), ofMac(head)], [[], []], "nobody was asked");
});

test("a yes of GitHub's Macs counts only if mac.yml of trunk said it of this very commit, and a red one whoever said it, also on a Mac", () => {
  const runs = "crates/host/src/orchard/runs.rs", check = STRICT.replace("data", "start"), SAYS = "Passed the Mac's part: 5 tests, 1 skipped, in 12 min, on GitHub's Macs";
  const old = git("rev-parse", "origin/trunk"), other = commit({ "x.txt": "x\n" }, { onto: old, branch: "other" }), head = pull({ [runs]: "// a\nfn a() {}\n" }, { check, isRead: false });
  review(head, { kind: "Strict review", strict: "Strict: start" });
  const ofGitHub = { context: "Mac", creator: { login: "github-actions[bot]", type: "Bot" }, target_url: "https://github.com/a/b/actions/runs/100" };
  const good = { id: 100, status: "completed", conclusion: "success", path: ".github/workflows/mac.yml", event: "workflow_dispatch", head_branch: "trunk", head_sha: old, display_title: `The Mac's part of ${head}`, jobs: [{ name: "rust:1/3", conclusion: "success" }, { name: "Result", conclusion: "success" }] }, clean = hub();
  const NOT = /the Mac's part did not pass at \w{7}: No result: GitHub does not show that \.github\/workflows\/mac\.yml of trunk said "Passed the Mac's part: .*", or its run has not ended yet\./;
  for (const [name, its, more] of [
    ["the workflow of a branch", { path: ".github/workflows/github.yml" }], ["a run of the same file in a branch", { head_branch: "part" }], ["one that a push began", { event: "push" }],
    ["one of another commit", { display_title: `The Mac's part of ${other}` }], ["one that did not end well", { conclusion: "failure" }], ["one that still runs", { conclusion: null, status: "in_progress" }],
    ["a file that trunk never had, under its name", { head_sha: other }], ["a run that GitHub does not know", { id: 101 }], ["no run at all", {}, { target_url: null }], ["an address that is none", {}, { target_url: "https://github.com/a/b/actions/runs/100/x" }],
    ["one that joined nothing, as after a tag with the name of trunk", { jobs: good.jobs.map(one => ({ ...one, conclusion: "skipped" })) }], ["one without the job that joins", { jobs: good.jobs.slice(0, 1) }], ["one whose jobs GitHub does not name", { jobs: null }],
    ["somebody whom GitHub does not name", { conclusion: "failure" }, { creator: null }],
  ]) {
    write(join(root, "hub.json"), JSON.stringify(clean));
    change(now => now.runs = [{ ...good, ...its }]);
    says(head, "success", SAYS, { ...ofGitHub, ...more });
    refuses(NOT);
    assert(!name || hub().pulls[0].state === "OPEN", name);
  }
  // A silent GitHub is a no.
  write(join(root, "hub.json"), JSON.stringify(clean));
  change(now => Object.assign(now, { runs: [good], isSilent: ["/actions/runs/"] }));
  says(head, "success", SAYS, ofGitHub);
  refuses(NOT);
  change(now => delete now.isSilent);
  const before = hub();
  assert(readFileSync(new URL("../.github/workflows/mac.yml", import.meta.url), "utf8").includes("\n    name: Result\n"));
  // Nobody has to prove a no.
  says(head, "failure", "Failed: process a_guard, on GitHub's Macs", { ...ofGitHub, target_url: null, minutes: 5 });
  refuses(/^#1 is red on a Mac, because the Mac's part did not pass at \w{7}: Failed: process a_guard, on GitHub's Macs\./m);
  // A no that a later answer lacks was still said.
  change(now => now.forgets = true);
  const forgets = hub();
  assert.match(works("status", "1"), /^ {2}red on a Mac at /m);
  write(join(root, "hub.json"), JSON.stringify(forgets));
  refuses(/^#1 is red on a Mac, because the Mac's part did not pass at \w{7}: Failed: process a_guard, on GitHub's Macs\./m);
  write(join(root, "hub.json"), JSON.stringify(before));
  assert.match(works("status", "1"), new RegExp(`^ {2}on a Mac at ${head.slice(0, 7)}: Passed the Mac's part: 5 tests, 1 skipped, in 12 min, on GitHub's Macs$`, "m"));
  assert.match(works("merge", "1"), /^The Mac's part: Passed the Mac's part: 5 tests, 1 skipped, in 12 min, on GitHub's Macs$/m);
});

test("a yes of GitHub's Macs also counts at an older commit of a change and at trunk, by the run of that commit, also on a Mac", () => {
  const runs = "crates/host/src/orchard/runs.rs", check = STRICT.replace("data", "start"), first = git("rev-parse", "origin/trunk"), byGitHub = (at, of = at) => {
    change(now => now.runs = [{ id: 100, status: "completed", conclusion: "success", path: ".github/workflows/mac.yml", event: "workflow_dispatch", head_branch: "trunk", head_sha: first, display_title: `The Mac's part of ${of}`, jobs: [{ name: "Result", conclusion: "success" }] }]);
    says(at, "success", "Passed the Mac's part: 5 tests, 1 skipped, in 12 min, on GitHub's Macs", { context: "Mac", creator: { type: "Bot" }, target_url: "https://github.com/a/b/actions/runs/100" });
  };
  // Trunk was red on a Mac, and only its own later yes ends that.
  const second = trunk({ "b.txt": "b\n" }), isRed = new RegExp(`^trunk IS RED ON A MAC since ${first.slice(0, 7)} or before: Failed: process a_guard$`, "m"), newest = () => /passed everything, also the Mac's part: (\w+)/.exec(works("status"))?.[1];
  says(first, "failure", "Failed: process a_guard", { context: "Mac" });
  says(second, "success", "Passed the whole: 5 tests");
  const before = hub();
  byGitHub(second, first);
  assert.equal(newest(), undefined);
  assert.match(works("status"), isRed);
  write(join(root, "hub.json"), JSON.stringify(before));
  byGitHub(second);
  assert.equal(newest(), second);
  assert.doesNotMatch(works("status"), isRed);
  const ran = pull({ [runs]: "// a\nfn a() {}\n" }, { onto: first, check, isRead: false }), last = merged(ran, second, undefined, check);
  review(last, { kind: "Strict review", strict: "Strict: start" });
  byGitHub(ran, last);
  refuses(/the Mac's part did not pass at \w{7}: No result: GitHub does not show that/);
  byGitHub(ran);
  assert.match(works("merge", "1"), new RegExp(`The Mac's part passed at ${ran.slice(0, 7)}, and only trunk came after that\\.`));
});

test("what GitHub's check of trunk left there gets its issue", () => {
  const at = trunk({ "b.txt": "b\n" }), one = { commit: at, file: "journeys/go-back.rs", name: "goes back", step: "Rust: the tests", is: "held", why: "it is a safety test", tries: { of: 9, passed: 9 }, load: { then: 31, again: 9 }, first: "it broke", said: "it broke\nand more" };
  assert.match(works("chance", "trunk"), /^No test failed by chance at \w{7}\.$/m);
  change(now => now.checks.push({ sha: at, output: { text: `What it reads:\n\n<!-- again ${JSON.stringify([one])} -->` } }));
  assert.match(works("chance", at), /^journeys\/go-back\.rs › goes back: https:\/\/example\.test\/issues\/100$/m);
  assert.match(hub().issues[0].title, /^Fails by chance: journeys\/go-back\.rs/);
  // The other one that runs the whole found something else at the same commit.
  const two = trunk({ "c.txt": "c\n" }), left = ["reads", "focus"].map(name => ({ sha: two, output: { text: `What it reads:\n\n<!-- again ${JSON.stringify([{ ...one, commit: two, file: `web/tests/browser/${name}.spec.ts` }])} -->` } }));
  change(now => now.checks.push(...left));
  assert.deepEqual(works("chance", two).match(/\w+(?=\.spec\.ts › goes back: https)/g), ["reads", "focus"]);
  assert.match(run("chance", "abc").error, /^Name the whole ID/);
  assert.match(run().error, /^Usage: /);
});

test("it asks GitHub over HTTPS, also in a copy that was made over SSH, also on a Mac", () => {
  for (const url of ["git@github.com:somebody/some.git", "ssh://git@github.com/somebody/some.git"]) {
    git("config", "remote.origin.url", url);
    // Nobody listens there, so nothing leaves this computer.
    git("config", "http.proxy", "http://127.0.0.1:9");
    git("config", "core.sshCommand", `touch "${root}/ssh"; false`);
    assert.match(run("chance", "trunk").error, /https:\/\/github\.com\/somebody\/some\.git/);
    assert(!existsSync(join(root, "ssh")));
  }
});
