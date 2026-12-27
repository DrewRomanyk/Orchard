// Joins finished pull requests into one commit. Linux tests all of it once, and a Mac what can differ there:
//
//   node scripts/join.mjs status                     what is open, what stands on what, what conflicts
//   node scripts/join.mjs make <name> <number…>      joins them in this order, as the branch train/<name>
//   node scripts/join.mjs check <name>               tests it on this computer and writes down the result
//   node scripts/join.mjs open <name> [more text]    opens its pull request, or writes its text anew
//   node scripts/join.mjs merge <number>             merges it, if both computers passed their part of exactly this commit
//
// Results are kept at GitHub, on the commit: a status with the verdict, which `merge` reads, and a
// comment with the details, which `open` copies. They prove that somebody who may write to this
// repository said so about this commit. They do not prove that the tests ran.
//
// `make` and `check` take the lock for heavy jobs themselves. Behind it, they would wait forever.
// Worktrees and logs are in ~/.cache/orchard/join. With its build, each worktree takes some 6 GB.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const cache = join(homedir(), ".cache/orchard");
const home = join(cache, "join");
/** `runs` is what `check.mjs` calls it at its end. A result only counts for that, so the name of its status has it too. */
const COMPUTERS = {
  darwin: { name: "Mac", runs: "the Mac's part", flags: "--mac" },
  linux: { name: "Linux", runs: "the whole", flags: "--browser" },
};
const computer = COMPUTERS[process.platform];
const statusOf = ({ name, runs }) => `join/${name}: ${runs}`;
const begins = ({ name, runs }, commit) => `**${name}, ${runs}, at ${short(commit)}: `;
const short = (sha) => sha.slice(0, 7);

class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };

function ask(command, args, { cwd = root, ...more } = {}) {
  return execFileSync(command, args, { cwd, encoding: "utf8", timeout: 60_000, maxBuffer: 1 << 28, stdio: ["pipe", "pipe", "pipe"], ...more }).trim();
}
const gh = (...args) => ask("gh", args);
const git = (...args) => ask("git", args);
const remote = (...args) => git("-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", ...args);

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
 * Runs a shell command in a worktree, behind the lock for heavy jobs. Each worktree has a build folder
 * of its own, whatever the caller has set. Cargo only compares times, so in a shared one it could test
 * what another worktree has built.
 */
function locked(folder, log, command) {
  console.log("Waits for the lock for heavy jobs, then runs. This takes minutes.");
  const [lock, ...flags] = process.platform === "darwin" ? ["lockf", "-k"] : ["flock"];
  writeFileSync(log, "");
  const child = spawn(lock, [...flags, join(cache, "heavy.lock"), "sh", "-c",
    `{ ${command}; } >> "$ORCHARD_JOIN_LOG" 2>&1`], {
    cwd: folder, detached: true, stdio: ["ignore", "inherit", "inherit"],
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
    return stopped ? refuse("Stopped before the end. Nothing was written down.") : code;
  });
}

const last = (text, lines = 20) => text.trimEnd().split("\n").slice(-lines).join("\n");

/** What the output of `check.mjs --verbose` says. */
function read(log) {
  const at = log.lastIndexOf("\nWhat ran: ");
  const [table, leftOut = ""] = at < 0 ? [""] : log.slice(at).split("\nLeft out, so this is not the whole suite:\n");
  const steps = [...table.matchAll(/^(pass   |FAIL   |not run) (.{8,9})  (.+)$/gm)].map(([, is, took, name]) => {
    is = is.trim();
    const from = log.indexOf(`\n== ${name}: `);
    const said = from < 0 ? "" : log.slice(from + 1, log.indexOf(`\n${is} ${took}  ${name}\n`, from));
    return { is, name, said, ...count(said) };
  });
  const sum = (what) => steps.reduce((all, one) => all + one[what], 0);
  const ran = /^\nWhat ran: (.+), [\d.]+ s:$/m.exec(table)?.[1];
  return { steps, ran, passed: sum("passed"), failed: sum("failed"), skipped: sum("skipped"), leftOut: leftOut.trimEnd() };
}

/** The tests in the output of cargo, node, playwright and unittest. */
function count(said) {
  const sum = (...patterns) => patterns.flatMap(pattern => [...said.matchAll(pattern)]).reduce((all, [, number]) => all + Number(number), 0);
  const failed = sum(/^test result: .*; (\d+) failed;/gm, /^(?:# )?fail (\d+)$/gm, /^ +(\d+) failed$/gm);
  const skipped = sum(/^test result: .*; (\d+) ignored;/gm, /^(?:# )?skipped (\d+)$/gm, /^ +(\d+) skipped$/gm);
  const passed = sum(/^test result: \w+\. (\d+) passed;/gm, /^(?:# )?pass (\d+)$/gm, /^ +(\d+) passed \(/gm);
  const python = {
    ran: sum(/^Ran (\d+) tests? in /gm),
    failed: sum(/^FAILED \(.*\bfailures=(\d+)/gm, /^FAILED \(.*\berrors=(\d+)/gm),
    skipped: sum(/^(?:OK|FAILED) \(.*\bskipped=(\d+)/gm),
  };
  // It counts a skipped part of a test too, so this can be too few and never too many.
  const ran = Math.max(0, python.ran - python.failed - python.skipped);
  return { passed: passed + ran, failed: failed + python.failed, skipped: skipped + python.skipped };
}

async function check(name) {
  const branch = branchOf(name);
  if (!computer) refuse("The two results that a merge needs are from a Mac and from Linux.");
  const commit = branches()[branch] ?? refuse(`There is no ${branch} at GitHub.`);
  fetch(commit);
  const folder = join(home, name);
  mkdirSync(home, { recursive: true });
  if (!existsSync(folder)) git("worktree", "add", "--quiet", "--detach", folder, commit);
  const there = (...args) => ask("git", args, { cwd: folder });
  if (there("status", "--porcelain")) refuse(`Somebody changed files in ${folder}, so this would not test the commit.`);
  there("checkout", "--quiet", "--detach", commit);

  const log = join(home, `${name}-${short(commit)}.log`);
  console.log(`${branch} is at ${short(commit)}. The log: ${log}`);
  const code = await locked(folder, log, "mise exec -- pnpm --dir web install --frozen-lockfile && "
    + (computer.name === "Linux" ? "mise exec -- pnpm --dir web exec playwright install chromium && " : "")
    + "mise exec -- node scripts/check.mjs --verbose " + computer.flags);
  if (there("rev-parse", "HEAD") !== commit || there("status", "--porcelain")) {
    refuse(`The files in ${folder} changed during the check, so its result belongs to no commit. Nothing was written down.`);
  }

  const said = readFileSync(log, "utf8");
  const { steps, ran, passed, failed, skipped, leftOut } = read(said);
  const good = code === 0 && passed > 0 && failed === 0 && ran === computer.runs;
  const numbers = `${passed} passed, ${failed} failed, ${skipped} skipped`;
  const wrong = steps.filter(one => one.is === "FAIL").map(one => [one.name, one.said]);
  if (ran && ran !== computer.runs) wrong.push([`It ran ${ran}, and not ${computer.runs}`, said]);
  if (!good && wrong.length === 0) wrong.push([`It ended with ${code}, and no step says why`, said]);
  const notRun = steps.filter(one => one.is === "not run").map(one => one.name);
  const silent = steps.filter(one => one.is === "pass" && one.passed === 0).map(one => one.name);
  const block = (text) => `~~~~~\n${text}\n~~~~~`;
  const text = [
    `${begins(computer, commit)}${good ? "passed" : "FAILED"}.** ${numbers}.`,
    ...wrong.map(([name, said]) => `**${name}**\n${block(last(said))}`),
    ...(notRun.length > 0 ? [`Not run, because something before it failed: ${notRun.join(", ")}`] : []),
    ...(silent.length > 0 ? [`Passed, but not by a test that ran: ${silent.join(", ")}`] : []),
    ...(leftOut ? [`Not run here:\n${block(leftOut)}`] : []),
  ].join("\n\n").replaceAll(homedir(), "~");
  console.log(`\n${text}\n`);

  const { html_url } = JSON.parse(again(() => gh("api", `repos/{owner}/{repo}/commits/${commit}/comments`, "-f", `body=${text}`)));
  again(() => gh("api", `repos/{owner}/{repo}/statuses/${commit}`, "-f", `context=${statusOf(computer)}`,
    "-f", `state=${good ? "success" : "failure"}`, "-f", `description=${numbers}`, "-f", `target_url=${html_url}`));
  console.log(`Written down: ${html_url}`);
  if (!good) process.exitCode = 1;
}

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
  const said = JSON.parse(gh("api", `repos/{owner}/{repo}/commits/${commit}/comments?per_page=100`)).map(one => one.body);
  const results = Object.values(COMPUTERS).flatMap((one) => {
    const own = said.filter(text => text.startsWith(begins(one, commit)));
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
  const { statuses } = JSON.parse(gh("api", `repos/{owner}/{repo}/commits/${headRefOid}/status?per_page=100`));
  for (const computer of Object.values(COMPUTERS)) {
    const { name, runs } = computer;
    const result = statuses.find(one => one.context === statusOf(computer));
    if (result?.state !== "success") refuse(`${name} ${result ? "did not pass" : "has no result of"} ${runs} for ${short(headRefOid)}.`);
    console.log(`${name}, ${runs}: ${result.description}`);
  }
  fetch(headRefOid);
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
  if (!command) refuse("Usage: node scripts/join.mjs status | make <name> <number…> | check <name> | open <name> [more text] | merge <number>");
  await command(...given);
} catch (error) {
  const late = error.code === "ETIMEDOUT" ? "It took longer than a minute." : "";
  console.error(error instanceof Refused ? error.message : [error.message, late].filter(Boolean).join("\n"));
  process.exitCode = 1;
}
