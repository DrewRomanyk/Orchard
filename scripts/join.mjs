// Joins finished pull requests into one commit. Linux tests all of it once, and a Mac what can differ there:
//
//   node scripts/join.mjs status                     what is open, what stands on what, what conflicts
//   node scripts/join.mjs make <name> <number…>      joins them in this order, as the branch train/<name>
//   node scripts/join.mjs check <name> [--whole]     tests it on this computer and writes down the result.
//                                                    GitHub starts this on Linux by itself, with --here for its own copy
//   node scripts/join.mjs open <name> [more text]    opens its pull request, or writes its text anew
//   node scripts/join.mjs merge <number>             merges it, if both computers passed their part of exactly this commit
//
// After a repair `check` runs only what failed or did not run on the last commit with a result, and what the
// difference can reach. check.mjs decides that. `--whole` runs everything again.
//
// Results are kept at GitHub, on the commit: a status with the verdict, and a comment with the details, which
// the status names. Where GitHub started the check, a check has the details. It says of each step on which commit it ran, and `merge` looks there. They prove that somebody
// who may write to this repository said so about this commit. They do not prove that the tests ran.
//
// `make` takes the lock for heavy jobs itself, and so does `check` on a Mac. Behind it, they would wait forever.
// On Linux `check` runs in the lane, see lane.mjs. If a newer one of the same branch replaces it, it ends with 75
// and writes nothing down.
// Worktrees and logs are in ~/.cache/orchard/join. With its build, each worktree takes some 6 GB.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NO_RESULT, REPLACED } from "./lane.mjs";
import { last, read } from "./what-ran.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const cache = join(homedir(), ".cache/orchard");
const home = join(cache, "join");
/** `runs` is what `check.mjs` calls it at its end. A result only counts for that, so the name of its status has it too. */
const COMPUTERS = {
  darwin: { name: "Mac", runs: "the Mac's part", flags: "--mac" },
  linux: { name: "Linux", runs: "the whole", flags: "--browser --joint" },
};
const computer = COMPUTERS[process.platform];
const statusOf = ({ name, runs }) => `join/${name}: ${runs}`;
const begins = ({ name, runs }, commit) => `**${name}, ${runs}, at ${short(commit)}: `;
const short = (sha) => sha.slice(0, 7);

class Refused extends Error {}
const refuse = (why, code = 1) => { throw Object.assign(new Refused(why), { code }); };

function ask(command, args, { cwd = root, ...more } = {}) {
  return execFileSync(command, args, { cwd, encoding: "utf8", timeout: 60_000, maxBuffer: 1 << 28, stdio: ["pipe", "pipe", "pipe"], ...more }).trim();
}
const gh = (...args) => ask("gh", args);
const git = (...args) => ask("git", args);
/** Over HTTPS, also in a copy that was made over SSH, which hung on Athena several times (2026-12). */
const HTTPS = ["git@github.com:", "ssh://git@github.com/"].flatMap(ssh => ["-c", `url.https://github.com/.insteadOf=${ssh}`]);
const remote = (...args) => git(...HTTPS, "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", ...args);

/** What a branch is at GitHub now, which its pull request sometimes learns later. */
function branches() {
  const lines = again(() => remote("ls-remote", "--heads", "origin")).split("\n").filter(Boolean);
  return Object.fromEntries(lines.map(line => line.split("\trefs/heads/").reverse()));
}

function openPulls() {
  const fields = "number,title,headRefName,headRefOid,baseRefName,isDraft";
  return JSON.parse(gh("pr", "list", "--state", "open", "--limit", "500", "--json", fields));
}

/** Pull requests whose commits are in there too, though nobody named them. */
function alongWith(commit, named, all) {
  const inside = new Set(git("rev-list", `origin/next..${commit}`).split("\n"));
  return all.filter(one => inside.has(one.headRefOid) && !named.includes(one.number)).map(one => `#${one.number}: ${one.title}`);
}

const fetch = (...shas) => again(() => remote("fetch", "--quiet", "origin", "+refs/heads/next:refs/remotes/origin/next", ...shas));

/** The tree of both together, or the files that conflict. */
function joined(one, other) {
  try {
    return { tree: git("merge-tree", "--write-tree", "--name-only", "--no-messages", one, other) };
  } catch (error) {
    if (error.status !== 1) throw error;
    return { files: error.stdout.trim().split("\n").slice(1) };
  }
}

function status() {
  const all = openPulls();
  const pulls = all.filter(({ baseRefName }) => {
    const seen = new Set();
    while (baseRefName !== "next" && !seen.has(baseRefName)) {
      seen.add(baseRefName);
      baseRefName = all.find(one => one.headRefName === baseRefName)?.baseRefName;
    }
    return baseRefName === "next";
  });
  fetch(...pulls.map(one => one.headRefOid));
  const inside = new Map(pulls.map(one => [one, new Set(git("rev-list", `origin/next..${one.headRefOid}`).split("\n"))]));
  const has = (one, other) => one !== other && inside.get(one).has(other.headRefOid);
  const rows = pulls.map((one) => {
    const below = pulls.filter(other => has(one, other));
    const nearest = below.filter(other => !below.some(between => has(between, other)));
    const base = pulls.find(other => other.headRefName === one.baseRefName);
    const on = [...new Set([...(base ? [base] : []), ...nearest])].map(other => "#" + other.number);
    const { files } = joined("origin/next", one.headRefOid);
    return ["#" + one.number, short(one.headRefOid), files ? "conflicts" : "joins", one.isDraft ? "draft" : "", on.join(" "),
      one.title + (files ? `\n      conflicts in ${files.join(", ")}` : "")];
  });
  const table = [["", "head", "with next", "", "stands on", "title"], ...rows];
  const wide = table[0].map((_, at) => Math.max(...table.map(row => row[at].length)));
  for (const row of table) console.log(row.map((text, at) => at < 5 ? text.padEnd(wide[at]) : text).join("  "));
}

const checkName = (name) => /^[a-z0-9][a-z0-9-]*$/.test(name ?? "") ? name : refuse("A name has small letters, digits and hyphens.");
const branchOf = (name) => "train/" + checkName(name);

async function make(name, ...numbers) {
  const branch = branchOf(name);
  const folder = join(home, name);
  if (numbers.length === 0) refuse("Name the pull requests to join, in their order.");
  if (existsSync(folder)) refuse(`${folder} is there already. Take another name, or remove it with: git worktree remove ${folder}`);
  const present = branches();
  if (present[branch]) refuse(`There is a ${branch} at GitHub already. Take another name.`);

  const all = openPulls();
  const pulls = numbers.map(number => all.find(one => one.number === Number(number)) ?? refuse(`#${number} is no open pull request.`));
  pulls.forEach(({ number, isDraft, headRefName, headRefOid, baseRefName }, at) => {
    if (isDraft) refuse(`#${number} is a draft.`);
    if (present[headRefName] !== headRefOid) {
      refuse(`#${number} says its head is ${short(headRefOid)}, but its branch is at ${short(present[headRefName] ?? "nothing")}. If somebody just pushed, try again in a minute.`);
    }
    if (baseRefName !== "next" && !pulls.slice(0, at).some(one => one.headRefName === baseRefName)) {
      refuse(`#${number} goes into ${baseRefName}, not next. If that is a pull request too, name it before this one.`);
    }
  });
  fetch(...pulls.map(one => one.headRefOid));

  // Nothing exists outside of git's objects until all of them are joined.
  let commit = git("rev-parse", "origin/next");
  for (const { number, title, headRefOid } of pulls) {
    const { tree, files } = joined(commit, headRefOid);
    if (files) refuse(`#${number} conflicts with next or with one before it, in:\n  ${files.join("\n  ")}\nNothing was made.`);
    commit = git("commit-tree", tree, "-p", commit, "-p", headRefOid, "-m", `Join #${number}: ${title}`);
    console.log(`#${number}  ${short(headRefOid)}  ${title}`);
  }
  for (const other of alongWith(commit, pulls.map(one => one.number), all)) console.log(`They bring this along: ${other}`);

  mkdirSync(home, { recursive: true });
  git("worktree", "add", "--quiet", "--detach", folder, commit);
  try {
    const log = join(home, `${name}-types.log`);
    const code = await locked(folder, log,
      "ORCHARD_WRITE_TYPES=1 mise exec -- cargo test --locked -p orchard-host --lib the_page_has_the_types_of_the_host");
    const said = readFileSync(log, "utf8");
    // Without the test of this name, cargo would pass with none.
    if (code !== 0 || !said.includes("test result: ok. 1 passed")) refuse(`The page's types could not be written:\n${last(said)}\nThe whole log: ${log}`);
    if (ask("git", ["status", "--porcelain"], { cwd: folder })) {
      ask("git", ["commit", "--quiet", "--all", "-m", "Write the page's types for all of them together"], { cwd: folder });
      console.log("The page's types changed, and that is committed.");
    }
    commit = ask("git", ["rev-parse", "HEAD"], { cwd: folder });
    remote("push", "--quiet", "origin", `${commit}:refs/heads/${branch}`);
  } catch (error) {
    git("worktree", "remove", "--force", folder);
    throw error;
  }
  console.log(`${branch} is at ${short(commit)}, in ${folder}`);
}

/**
 * Runs a shell command in a worktree, behind the lock for heavy jobs or in the lane. Each worktree has a build folder
 * of its own, whatever the caller has set. Cargo only compares times, so in a shared one it could test
 * what another worktree has built.
 */
function locked(folder, log, command, lane) {
  console.log(lane ? "Runs in the lane, once no other check does. This takes minutes." : "Waits for the lock for heavy jobs, then runs. This takes minutes.");
  // With -o nothing that the command leaves behind can keep the lock.
  // The lane has the other end of its input, so it ends with this process, however that ends.
  const [first, ...flags] = lane ? [process.execPath, join(root, "scripts/lane.mjs"), "--with-input", "--branch", lane.branch, "--commit", lane.commit, "--"]
    : [...(process.platform === "darwin" ? ["lockf", "-k"] : ["flock", "-o"]), join(cache, "heavy.lock")];
  writeFileSync(log, "");
  const child = spawn(first, [...flags, "sh", "-c", `{ ${command}; } >> "$ORCHARD_JOIN_LOG" 2>&1`], {
    cwd: folder, detached: true, stdio: [lane ? "pipe" : "ignore", "inherit", "inherit"],
    env: {
      ...process.env, CARGO_TARGET_DIR: join(folder, "target"), ORCHARD_JOIN_LOG: log,
      // Otherwise each new worktree would look for a browser in its own node_modules, where there is none.
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache/ms-playwright"),
    },
  });
  // The lock, the shell and the check are one group, and the check ends what it started itself.
  let stopped = false;
  const stop = (signal) => {
    stopped = true;
    process.kill(-child.pid, signal);
  };
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  signals.forEach(signal => process.on(signal, stop));
  return new Promise((done, failed) => child.on("error", failed).on("close", done)).then((code) => {
    signals.forEach(signal => process.off(signal, stop));
    // It says nothing about the commit.
    return stopped ? refuse("Stopped before the end. Nothing was written down.", NO_RESULT) : code;
  });
}

/** The result as check.mjs wrote it, hidden in the comment. No name of a test may end that early. */
const hidden = (result) => `<!-- result ${JSON.stringify(result).replaceAll(">", "\\u003e")} -->`;
/** GitHub takes 65536 letters. If a whole page of tests fails, only the names of the files stay. */
const fitting = (result) => JSON.stringify(result).length < 30_000 ? result
  : { ...result, failed: Object.fromEntries(Object.keys(result.failed).map(name => [name, []])) };
/** Only the last thing in a comment, because what a test says stands above it and could look the same. */
const HIDDEN = /\n\n<!-- result ([^\n>]*) -->\s*$/;

/** What the present status of a computer on a commit says, with the result in the comment or the check that it names. */
function resultOn(commit, computer) {
  const { statuses } = JSON.parse(again(() => gh("api", `repos/{owner}/{repo}/commits/${commit}/status?per_page=100`)));
  const status = statuses.find(one => one.context === statusOf(computer));
  const [, comment, check] = /(?:#commitcomment-(\d+)|\/runs\/(\d+))$/.exec(status?.target_url ?? "") ?? [];
  if (!comment && !check) return { status };
  const its = JSON.parse(again(() => gh("api", comment ? `repos/{owner}/{repo}/comments/${comment}` : `repos/{owner}/{repo}/check-runs/${check}`)));
  const body = (comment ? its.body : its.output?.text) ?? "", said = body.replace(HIDDEN, "");
  try {
    const result = JSON.parse(HIDDEN.exec(body)[1]);
    const isWhole = result.commit === commit && result.what === computer.runs && [result.passed, result.failed, result.notRun].every(Boolean);
    return { status, said, result: isWhole ? result : undefined };
  } catch {
    return { status, said };
  }
}

/**
 * What a result takes from earlier commits although no result there says that it ran on that very commit and passed.
 * So a chain of results always ends where something ran.
 */
function unproven({ commit, passed }, computer) {
  return Object.entries(passed).filter(([at]) => at !== commit).flatMap(([at, names]) => {
    const ran = isBefore(at, commit) ? resultOn(at, computer).result?.passed[at] ?? [] : [];
    return names.filter(name => !ran.includes(name)).map(name => ({ at, name }));
  });
}
function isBefore(one, other) {
  if (!/^[0-9a-f]{40}$/.test(one)) return false;
  try {
    git("merge-base", "--is-ancestor", one, other);
    return true;
  } catch {
    return false;
  }
}

/** The result of this computer on the nearest commit of the branch, which can be this one. */
function lastResult(commit) {
  for (const at of git("rev-list", "--first-parent", `origin/next..${commit}`).split("\n").filter(Boolean)) {
    const { result } = resultOn(at, computer);
    if (!result) continue;
    for (const { at, name } of unproven(result, computer)) result.passed[at] = result.passed[at].filter(one => one !== name);
    return result;
  }
}

/** Files of tests are only counted, because the hidden result has their names. */
function inShort(names) {
  const files = names.filter(name => name.includes("/")).length;
  return [...names.filter(name => !name.includes("/")), ...(files > 0 ? [`${files} files of tests`] : [])].join(", ");
}

/** No step of a check ends with this. */
const CHANGED = 78;

async function check(name, ...flags) {
  const branch = branchOf(name);
  if (flags.some(one => !["--whole", "--here"].includes(one))) refuse("After the name, check only takes --whole and --here.");
  /** In the copy that this file belongs to, which github/checks.mjs keeps for that. Its logs stay there too. */
  const isHere = flags.includes("--here");
  if (!computer) refuse("The two results that a merge needs are from a Mac and from Linux.");
  const commit = branches()[branch] ?? refuse(`There is no ${branch} at GitHub.`);
  fetch(commit);
  const folder = isHere ? root : join(home, name), logs = isHere ? join(root, "target/join") : home;
  if (isHere && git("rev-parse", "HEAD") !== commit) refuse(`${branch} is at ${short(commit)}, and this copy is not. Nothing was written down.`, NO_RESULT);
  if (isHere) rmSync(logs, { recursive: true, force: true });
  mkdirSync(logs, { recursive: true });
  if (!existsSync(folder)) git("worktree", "add", "--quiet", "--detach", folder, commit);

  // Of this run alone, because another check of the same commit can begin while this one still reads its own.
  const log = join(logs, `${name}-${short(commit)}-${process.pid}.log`), written = `${log}.json`, before = `${log}.before.json`, end = `${log}.end`;
  console.log(`${branch} is at ${short(commit)}. The log: ${log}`);
  const earlier = flags.includes("--whole") ? undefined : lastResult(commit);
  if (earlier) {
    writeFileSync(before, JSON.stringify(earlier));
    console.log(`Goes on from the result of ${short(earlier.commit)}: only what failed there, and what can differ since. With --whole everything runs.`);
  }
  if (branches()[branch] !== commit) refuse(`${branch} moved on from ${short(commit)} meanwhile. Check it again.`, isHere ? NO_RESULT : 1);
  // All of it in its turn, because before and after that another check of this branch can use the folder.
  const code = await locked(folder, log, `[ -z "$(git status --porcelain)" ] || exit ${CHANGED}; git checkout --quiet --detach ${commit} && `
    + "mise exec -- pnpm --dir web install --frozen-lockfile && "
    + (computer.name === "Linux" ? "mise exec -- pnpm --dir web exec playwright install chromium && " : "")
    + "mise exec -- node scripts/check.mjs --verbose " + computer.flags
    + ' --write "$ORCHARD_JOIN_LOG.json"' + (earlier ? ' --after "$ORCHARD_JOIN_LOG.before.json"' : "")
    + '; code=$?; { git rev-parse HEAD; git status --porcelain; } > "$ORCHARD_JOIN_LOG.end"; exit $code', computer.name === "Linux" && { branch, commit });
  if (code === CHANGED) refuse(`Somebody changed files in ${folder}, so this would not test the commit.`);
  if (code === REPLACED) refuse("A newer check of this branch took its place. Nothing was written down.", REPLACED);
  if (code === NO_RESULT) refuse("It has no result. Nothing was written down.", NO_RESULT);
  if (readFileSync(end, "utf8").trim() !== commit) {
    refuse(`The files in ${folder} changed during the check, so its result belongs to no commit. Nothing was written down.`);
  }

  const said = readFileSync(log, "utf8");
  const { steps, ran, passed, failed, skipped, leftOut } = read(said);
  const result = existsSync(written) ? JSON.parse(readFileSync(written, "utf8")) : undefined;
  const isCovered = result?.commit === commit && result.what === computer.runs && isComplete(result) && unproven(result, computer).length === 0;
  const good = code === 0 && passed > 0 && failed === 0 && ran === computer.runs && isCovered;
  const numbers = `${passed} passed, ${failed} failed, ${skipped} skipped`;
  const wrong = steps.filter(one => one.is === "FAIL").map(one => [one.name, one.said]);
  if (ran && ran !== computer.runs) wrong.push([`It ran ${ran}, and not ${computer.runs}`, said]);
  if (ran === computer.runs && code === 0 && !isCovered) wrong.push(["It does not say of every step where it ran", said]);
  if (!good && wrong.length === 0) wrong.push([`It ended with ${code}, and no step says why`, said]);
  const notRun = steps.filter(one => one.is === "not run").map(one => one.name);
  const silent = steps.filter(one => one.is === "pass" && one.passed === 0).map(one => one.name);
  const block = (text) => `~~~~~\n${text}\n~~~~~`;
  const text = [
    `${begins(computer, commit)}${good ? "passed" : "FAILED"}.** ${numbers}.`,
    ...wrong.map(([name, said]) => `**${name}**\n${block(last(said))}`),
    ...Object.entries(result?.failed ?? {}).filter(([, tests]) => tests.length > 0).map(([name, tests]) => `Failed in ${name}:\n${block(tests.join("\n"))}`),
    ...(notRun.length > 0 ? [`Not run, because something before it failed: ${notRun.join(", ")}`] : []),
    ...Object.entries(result?.passed ?? {}).filter(([at]) => at !== commit).map(([at, names]) => `Not run again, because it passed at ${short(at)} and nothing since can reach it: ${inShort(names)}`),
    ...(silent.length > 0 ? [`Passed, but not by a test that ran: ${silent.join(", ")}`] : []),
    ...(leftOut ? [`Not run here:\n${block(leftOut)}`] : []),
  ].join("\n\n").replaceAll(homedir(), "~").replaceAll("<!--", "<! --");
  console.log(`\n${text}\n`);
  const body = result ? `${text.slice(0, 30_000)}\n\n${hidden(fitting(result))}` : text.slice(0, 60_000);

  const url = isHere ? putAsCheck(computer, commit, good, numbers, body)
    : JSON.parse(again(() => gh("api", `repos/{owner}/{repo}/commits/${commit}/comments`, "-f", `body=${body}`))).html_url;
  again(() => gh("api", `repos/{owner}/{repo}/statuses/${commit}`, "-f", `context=${statusOf(computer)}`,
    "-f", `state=${good ? "success" : "failure"}`, "-f", `description=${numbers}`, "-f", `target_url=${url}`));
  console.log(`Written down: ${url}`);
  if (!good) process.exitCode = 1;
}

/** A job of GitHub may write no comment unless it may also push, so its result is the text of a check. */
function putAsCheck(computer, commit, good, numbers, body) {
  const { id } = JSON.parse(again(() => gh("api", "repos/{owner}/{repo}/check-runs", "-f", `name=Details of ${statusOf(computer)}`, "-f", `head_sha=${commit}`,
    "-f", `conclusion=${good ? "success" : "failure"}`, "-f", `output[title]=${numbers}`, "-f", "output[summary]=What join.mjs merge reads", "-f", `output[text]=${body}`)));
  return `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/runs/${id}`;
}

const isComplete = ({ passed, failed, notRun }) =>
  Object.values(passed).flat().length > 0 && Object.keys(failed).length + notRun.length === 0;

/** GitHub does not always answer. Only for what may happen twice. */
function again(what, more = 2) {
  try {
    return what();
  } catch (error) {
    if (more === 0) throw error;
    return again(what, more - 1);
  }
}

function open(name, ...more) {
  const branch = branchOf(name);
  const commit = branches()[branch] ?? refuse(`There is no ${branch} at GitHub.`);
  fetch(commit);
  const parts = [...git("log", "--first-parent", "--reverse", "--format=%s", `origin/next..${commit}`).matchAll(/^Join #(\d+): (.+)$/gm)];
  if (parts.length === 0) refuse(`${branch} has no pull requests that next does not have.`);
  const contains = [
    ...parts.map(([, number, title]) => `#${number}: ${title}`),
    ...alongWith(commit, parts.map(([, number]) => Number(number)), openPulls()).map(one => `${one} (came along with another)`),
  ];
  const said = JSON.parse(gh("api", `repos/{owner}/{repo}/commits/${commit}/comments?per_page=100`)).map(one => one.body.replace(HIDDEN, ""));
  const results = Object.values(COMPUTERS).flatMap((one) => {
    const own = said.filter(text => text.startsWith(begins(one, commit)));
    // Where GitHub started it, no comment has it. It is the last word, so it stands last.
    const { said: put } = resultOn(commit, one);
    if (put?.startsWith(begins(one, commit)) && !own.includes(put)) own.push(put);
    return own.length > 0 ? own : [`**${one.name}, ${one.runs}:** no result for ${short(commit)} yet.`];
  });
  const text = [
    `${contains.length} pull requests joined into one commit, so that they are tested once together.`,
    `## Contains\n\n${contains.map(one => `- ${one}`).join("\n")}`,
    `## What ran\n\n${results.join("\n\n")}`,
    ...more,
  ].join("\n\n");
  const [there] = JSON.parse(gh("pr", "list", "--state", "open", "--base", "next", "--head", branch, "--json", "number,url"));
  const title = `Joint merge ${name}: ${parts.map(([, number]) => "#" + number).join(", ")}`;
  const given = { input: text };
  if (there) ask("gh", ["pr", "edit", String(there.number), "--title", title, "--body-file", "-"], given);
  console.log(there?.url ?? ask("gh", ["pr", "create", "--base", "next", "--head", branch, "--title", title, "--body-file", "-"], given));
}

function merge(number) {
  if (!/^\d+$/.test(number ?? "")) refuse("Name the number of the pull request.");
  const look = () => JSON.parse(gh("pr", "view", number, "--json", "state,isDraft,baseRefName,headRefName,headRefOid"));
  const { state, isDraft, baseRefName, headRefName, headRefOid } = look();
  if (state !== "OPEN" || isDraft) refuse(`#${number} is ${isDraft ? "a draft" : state.toLowerCase()}.`);
  if (baseRefName !== "next" || !headRefName.startsWith("train/")) refuse(`#${number} goes from ${headRefName} into ${baseRefName}. This only merges train/… into next.`);
  if (branches()[headRefName] !== headRefOid) refuse(`${headRefName} has moved on from ${short(headRefOid)}.`);
  fetch(headRefOid);
  for (const computer of Object.values(COMPUTERS)) {
    const { name, runs } = computer;
    const { status, result } = resultOn(headRefOid, computer);
    if (status?.state !== "success") refuse(`${name} ${status ? "did not pass" : "has no result of"} ${runs} for ${short(headRefOid)}.`);
    if (!result || !isComplete(result)) refuse(`${name} does not say of every step of ${runs} that it passed for ${short(headRefOid)}. Check it again.`);
    const [first] = unproven(result, computer);
    if (first) refuse(`${name} says that "${first.name}" passed at ${short(first.at)}, but no result there says that it ran. Check it again with --whole.`);
    console.log(`${name}, ${runs}: ${status.description}`);
    for (const [at, names] of Object.entries(result.passed)) if (at !== headRefOid) console.log(`  Passed at ${short(at)}, and nothing since can reach it: ${inShort(names)}`);
  }
  const since = git("rev-list", "--count", "--no-merges", `${headRefOid}..origin/next`);
  if (since !== "0") console.log(`next got ${since} commits meanwhile, which nobody tested together with this.`);
  gh("pr", "merge", number, "--merge", "--match-head-commit", headRefOid);
  if (look().state !== "MERGED") refuse(`GitHub took the order, but #${number} is not merged yet. Look there.`);
  console.log(`#${number} is merged at ${short(headRefOid)}.`);
  const folder = join(home, headRefName.slice("train/".length));
  if (existsSync(folder)) console.log(`Its worktree can go: git worktree remove ${folder}`);
}

const [what, ...given] = process.argv.slice(2);
const command = new Map(Object.entries({ status, make, check, open, merge })).get(what);
try {
  if (!command) refuse("Usage: node scripts/join.mjs status | make <name> <number…> | check <name> [--whole] | open <name> [more text] | merge <number>");
  await command(...given);
} catch (error) {
  const late = error.code === "ETIMEDOUT" ? "It took longer than a minute." : "";
  console.error(error instanceof Refused ? error.message : [error.message, late].filter(Boolean).join("\n"));
  process.exitCode = error instanceof Refused ? error.code : 1;
}
