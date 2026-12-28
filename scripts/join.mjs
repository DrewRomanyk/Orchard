// Joins finished pull requests into one commit. Linux tests all of it once, and a Mac what can differ there:
//
//   node scripts/join.mjs status                     what is open, what stands on what, what conflicts
//   node scripts/join.mjs make <name> <number…>      joins them in this order, as the branch train/<name>
//   node scripts/join.mjs check <name> [--whole]     tests it on this computer and writes down the result.
//                                                    GitHub starts this on Linux by itself, with --here for its own copy
//   node scripts/join.mjs check <name> --half rest   the same without the pages, and --half pages only them, for two computers
//                                                    with Linux. Both halves of one commit count like the whole
//   node scripts/join.mjs halves <commit>            what they say together
//   node scripts/join.mjs open <name> [more text]    opens its pull request, or writes its text anew
//   node scripts/join.mjs merge <number>             merges it, if both computers passed their part of exactly this commit
//                                                    and next is not really red, unless --repairs "<how>" says what this does about it
//   node scripts/join.mjs chance <commit>            opens or renews the issue of each test that failed there by chance,
//                                                    and lists those that nobody repaired in time. `merge` does it too.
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
import { keyOf, passedWith } from "./chance.mjs";
import { CHANCE, openBefore, openOnes, overdue, putDown, readIssues } from "./chance-issues.mjs";
import { NO_RESULT, REPLACED } from "./lane.mjs";
import { HALVES as BOTH, hasRepeated, HIDDEN, hidden, last, lastLinux, ONLY_BY_CHANCE, PASSED_THE_WHOLE, read, whyFailed } from "./what-ran.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const cache = join(homedir(), ".cache/orchard");
const home = join(cache, "join");
/** `runs` is what `check.mjs` calls it at its end. A result only counts for that, so the name of its status has it too. */
const COMPUTERS = {
  darwin: { name: "Mac", runs: "the Mac's part", flags: "--mac --joint" },
  linux: { name: "Linux", runs: "the whole", flags: "--browser --joint" },
};
const computer = COMPUTERS[process.platform];
/** Two computers with Linux can share the whole. Each writes down its half like a computer of its own, and `whole` puts them together. */
const HALVES = Object.fromEntries(Object.entries(BOTH).map(([half, runs]) => [half, { name: "Linux", runs, flags: `--browser --joint --half ${half}` }]));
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
  keepOthers(commit, present);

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

/** The pull requests that somebody joined into this commit. */
const joinedIn = commit => [...git("log", "--first-parent", "--reverse", "--format=%s", `origin/next..${commit}`).matchAll(/^Join #(\d+): (.+)$/gm)];

/**
 * Another name for the same pull requests must not forget what failed by chance under this one. So those tests get their
 * issues, and then neither a check nor a merge lets them do it again. A branch
 * that had this name before is another one.
 */
function keepOthers(commit, present) {
  const parts = new Set(joinedIn(commit).map(([, number]) => number));
  const pulls = JSON.parse(gh("pr", "list", "--state", "all", "--base", "next", "--limit", "200", "--json", "state,headRefName,headRefOid"));
  const heads = new Set([...Object.entries(present), ...pulls.filter(one => one.state !== "MERGED").map(one => [one.headRefName, one.headRefOid])].filter(([name]) => name.startsWith("train/")).map(([, head]) => head).filter(head => head !== commit));
  if (heads.size === 0) return;
  fetch(...heads);
  const failures = [...heads].filter(head => joinedIn(head).some(([, number]) => parts.has(number)))
    .flatMap(head => Object.values(COMPUTERS).flatMap(one => byChance(failedIn(lastResult(head, one)))));
  if (failures.length > 0) for (const { key, url } of putDown(gh, readIssues(gh), failures)) console.log(`Failed by chance in another joint change of these: ${key}: ${url}`);
}

/** GitHub takes 65536 letters. If a whole page of tests fails, only the names of the files stay. */
const fitting = (result) => JSON.stringify(result).length < 30_000 ? result
  : { ...result, failed: Object.fromEntries(Object.keys(result.failed).map(name => [name, []])), again: result.again?.map(one => ({ ...one, said: one.first })) };

/** What the present status of a computer on a commit says, with the result in the comment or the check that it names. */
const nowOn = commit => JSON.parse(again(() => gh("api", `repos/{owner}/{repo}/commits/${commit}/status?per_page=100`))).statuses;
function resultOn(commit, computer, statuses = nowOn(commit)) {
  const status = statuses.find(one => one.context === statusOf(computer));
  const [, comment, check] = /(?:#commitcomment-(\d+)|\/runs\/(\d+))$/.exec(status?.target_url ?? "") ?? [];
  if (!comment && !check) return { status };
  const its = JSON.parse(again(() => gh("api", comment ? `repos/{owner}/{repo}/comments/${comment}` : `repos/{owner}/{repo}/check-runs/${check}`)));
  // GitHub's time, because two computers can disagree about it.
  const came = its.created_at ?? its.completed_at;
  const body = (comment ? its.body : its.output?.text) ?? "", said = body.replace(HIDDEN(), "");
  try {
    const result = JSON.parse(HIDDEN().exec(body)[1]);
    const isWhole = result.commit === commit && result.what === computer.runs && [result.passed, result.failed, result.notRun, ...(Object.values(HALVES).includes(computer) ? [result.elsewhere] : [])].every(Boolean);
    return { status, came, said, result: isWhole ? result : undefined };
  } catch {
    return { status, came, said };
  }
}

/**
 * What a computer says of a commit. For the whole that is what one computer or two halves say, whichever came last. Of two
 * halves `state` is only a success if both passed and together name every step that either of them knows.
 *
 * A half counts by the time of its result. Its status can be newer, because one that begins again or is lost still names
 * the result before. Otherwise a half from before the whole could hide what the whole found after it. And whatever counts,
 * all that ever failed here stays in `seen`, or a test could fail by chance twice.
 */
function saidOf(commit, computer) {
  const statuses = nowOn(commit), one = resultOn(commit, computer, statuses);
  if (computer !== COMPUTERS.linux) return one;
  const [since, wrote] = [one.status?.updated_at ?? "", one.came ?? one.status?.updated_at ?? ""], both = Object.values(HALVES).map(its => ({ runs: its.runs, ...resultOn(commit, its, statuses) }));
  const seen = [one, ...both].flatMap(({ result }) => failedIn(result)), whole = one.result && { ...one.result, seen };
  const halves = both.map(({ runs, status, came, result }) => {
    const isNew = came > wrote;
    return { runs, isNew, result: isNew ? result : undefined, status: status?.updated_at > since && (isNew || status.state !== "success") ? status : undefined };
  });
  if (!halves.some(half => half.status)) return { ...one, result: whole };
  const results = halves.map(half => half.result).filter(Boolean), all = what => results.flatMap(what);
  const passed = {};
  for (const [at, names] of all(one => Object.entries(one.passed))) passed[at] = [...new Set([...passed[at] ?? [], ...names])];
  const failed = Object.assign({}, ...all(one => one.failed)), notRun = all(one => one.notRun), known = new Set([...Object.values(passed).flat(), ...Object.keys(failed), ...notRun]);
  // What each leaves to the other has to be there. A step that is in neither half would be missing without a word.
  const lost = [...new Set(all(one => one.elsewhere))].filter(name => !known.has(name));
  // While no half has ended, the whole before them still says what failed and what a check can go on from.
  const result = results.length === 0 ? whole : { commit, what: computer.runs, passed, failed, notRun: [...notRun, ...lost], elsewhere: [], seen, again: all(one => one.again ?? []) };
  const states = halves.map(half => half.status?.state), isWhole = results.length === halves.length && lost.length === 0 && isComplete(result);
  const state = states.includes("failure") ? "failure" : states.includes("error") ? "error" : !states.every(one => one === "success") ? "pending" : isWhole ? "success" : "failure";
  const says = halves.map(({ runs, status }) => `${runs}: ${status?.description ?? "no result yet"}`).join(". ");
  return { status: { state, description: lost.length > 0 && states.every(one => one === "success") ? `In neither half: ${inShort(lost)}` : says }, result, halves };
}

/**
 * What a result takes from earlier commits although no result there says that it ran on that very commit and passed.
 * So a chain of results always ends where something ran.
 */
function unproven({ commit, passed }, computer) {
  return Object.entries(passed).filter(([at]) => at !== commit).flatMap(([at, names]) => {
    const ran = isBefore(at, commit) ? saidOf(at, computer).result?.passed[at] ?? [] : [];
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

/** The result of a computer on the nearest commit of the branch, which can be this one. */
function lastResult(commit, computer) {
  for (const at of git("rev-list", "--first-parent", `origin/next..${commit}`).split("\n").filter(Boolean)) {
    const { result } = saidOf(at, computer);
    if (!result) continue;
    for (const { at, name } of unproven(result, computer)) result.passed[at] = result.passed[at].filter(one => one !== name);
    return result;
  }
}

/** Each test that failed at this commit or in an earlier check of the same joint change. */
const failedIn = result => [...new Map([...result?.seen ?? [], ...result?.again ?? []].map(one => [`${one.commit} ${one.project} ${keyOf(one)}`, one])).values()];
/** Those that then passed each time, also the ones that stayed red. */
const byChance = some => some.filter(one => ["held", "chance"].includes(one.is));

/** Files of tests are only counted, because the hidden result has their names. */
function inShort(names) {
  const files = names.filter(name => name.includes("/")).length;
  return [...names.filter(name => !name.includes("/")), ...(files > 0 ? [`${files} files of tests`] : [])].join(", ");
}

/** All that was ever said of a commit, the newest first. */
const statusesOf = commit => JSON.parse(again(() => gh("api", `repos/{owner}/{repo}/commits/${commit}/statuses?per_page=100`)));

/** The heads of the pull requests in this commit whose own check has repeated what they bring. */
function repeatedIn(commit) {
  const heads = git("log", "--first-parent", "--merges", "--format=%P", `origin/next..${commit}`).split("\n").filter(Boolean).map(line => line.split(" ")[1]);
  return heads.filter((head) => {
    try {
      return hasRepeated(lastLinux(statusesOf(head)));
    } catch {
      return false;
    }
  });
}

/** What has to be said at the commit if this ends before a result. Otherwise it would look for ever as if it still ran. */
let withoutResult;
/** No step of a check ends with this. */
const CHANGED = 78;

async function check(name, ...given) {
  const branch = branchOf(name), half = given.includes("--half") ? given[given.indexOf("--half") + 1] : undefined, flags = given.filter((one, at) => one !== "--half" && given[at - 1] !== "--half");
  if (flags.some(one => !["--whole", "--here"].includes(one)) || given.includes("--half") && !Object.hasOwn(HALVES, half ?? "")) refuse("After the name, check only takes --whole, --here and --half rest or --half pages.");
  if (half && process.platform !== "linux") refuse("Only computers with Linux share the whole.");
  const computer = half ? HALVES[half] : COMPUTERS[process.platform];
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
  const log = join(logs, `${name}-${short(commit)}-${process.pid}.log`), written = `${log}.json`, before = `${log}.before.json`, known = `${log}.known.json`, repeated = `${log}.repeated.json`, end = `${log}.end`;
  console.log(`${branch} is at ${short(commit)}. The log: ${log}`);
  const latest = lastResult(commit, half ? COMPUTERS.linux : computer), earlier = flags.includes("--whole") ? undefined : latest;
  /** All that failed in the checks of this joint change before. A test may do that by chance once, however often somebody checks. */
  const seen = failedIn(latest).map(one => ({ ...one, said: one.first })).slice(-50);
  writeFileSync(repeated, JSON.stringify(repeatedIn(commit)));
  let late;
  try {
    const issues = readIssues(gh);
    late = overdue(issues);
    writeFileSync(known, JSON.stringify({ open: openOnes(issues), seen: byChance(seen).map(keyOf) }));
  } catch (error) {
    console.log(`Nobody could read which tests have failed by chance before, so none may now: ${error.message.split("\n").slice(0, 3).join("\n")}`);
  }
  if (earlier) {
    writeFileSync(before, JSON.stringify(earlier));
    console.log(`Goes on from the result of ${short(earlier.commit)}: only what failed there, and what can differ since. With --whole everything runs.`);
  }
  if (branches()[branch] !== commit) refuse(`${branch} moved on from ${short(commit)} meanwhile. Check it again.`, isHere ? NO_RESULT : 1);
  // What this half said before no longer counts, but it still names what failed there, for whoever reads it meanwhile.
  if (half) {
    const { status } = resultOn(commit, computer);
    const put = (state, description) => again(() => gh("api", `repos/{owner}/{repo}/statuses/${commit}`, "-f", `context=${statusOf(computer)}`, "-f", `state=${state}`, "-f", `description=${description}`, ...(status?.target_url ? ["-f", `target_url=${status.target_url}`] : [])));
    put("pending", "It runs, or waits in the lane");
    withoutResult = () => put("error", "No result: it ended before it had one");
  }
  // All of it in its turn, because before and after that another check of this branch can use the folder.
  const code = await locked(folder, log, `[ -z "$(git status --porcelain)" ] || exit ${CHANGED}; git checkout --quiet --detach ${commit} && `
    + "mise exec -- pnpm --dir web install --frozen-lockfile && "
    + (computer.name === "Linux" ? "mise exec -- pnpm --dir web exec playwright install chromium && " : "")
    + "mise exec -- node scripts/check.mjs --verbose " + computer.flags
    + ' --repeated "$ORCHARD_JOIN_LOG.repeated.json" --write "$ORCHARD_JOIN_LOG.json"' + (late ? ' --known "$ORCHARD_JOIN_LOG.known.json"' : "") + (earlier ? ' --after "$ORCHARD_JOIN_LOG.before.json"' : "")
    + '; code=$?; { git rev-parse HEAD; git status --porcelain; } > "$ORCHARD_JOIN_LOG.end"; exit $code', computer.name === "Linux" && { branch, commit });
  if (code === CHANGED) refuse(`Somebody changed files in ${folder}, so this would not test the commit.`);
  if (code === REPLACED) refuse("A newer check of this branch took its place. Nothing was written down.", REPLACED);
  if (code === NO_RESULT) refuse("It has no result. Nothing was written down.", NO_RESULT);
  if (readFileSync(end, "utf8").trim() !== commit) {
    refuse(`The files in ${folder} changed during the check, so its result belongs to no commit. Nothing was written down.`);
  }

  const said = readFileSync(log, "utf8");
  const { steps, ran, passed, failed, once, skipped, leftOut, verdict } = read(said);
  const result = existsSync(written) ? { ...JSON.parse(readFileSync(written, "utf8")), seen } : undefined;
  const chance = result?.again?.filter(one => one.is === "chance") ?? [];
  const isCovered = result?.commit === commit && result.what === computer.runs && isComplete(result) && unproven(result, half ? COMPUTERS.linux : computer).length === 0;
  const good = code === 0 && passed > 0 && failed === 0 && ran === computer.runs && isCovered && (once === 0 || chance.length > 0);
  const gone = seen.filter(one => !result?.again?.some(now => keyOf(now) === keyOf(one)));
  const how = !good ? "FAILED" : chance.length > 0 ? passedWith(chance) : "passed";
  const numbers = `${passed} passed, ${failed} failed, ${once > 0 ? `${once} failed once, ` : ""}${skipped} skipped`;
  const wrong = steps.filter(one => one.is === "FAIL").map(one => [one.name, whyFailed(one.said).text]);
  if (ran && ran !== computer.runs) wrong.push([`It ran ${ran}, and not ${computer.runs}`, last(said)]);
  if (ran === computer.runs && code === 0 && !isCovered) wrong.push(["It does not say of every step where it ran", last(said)]);
  if (!good && wrong.length === 0) wrong.push([`It ended with ${code}, and no step says why`, last(said)]);
  const notRun = steps.filter(one => one.is === "not run").map(one => one.name);
  const silent = steps.filter(one => one.is === "pass" && one.passed === 0).map(one => one.name);
  const block = (text) => `~~~~~\n${text}\n~~~~~`;
  const text = [
    `${begins(computer, commit)}${how}.** ${numbers}.`,
    ...(verdict ? [block(verdict)] : []),
    ...wrong.map(([name, said]) => `**${name}**\n${block(said)}`),
    ...Object.entries(result?.failed ?? {}).filter(([, tests]) => tests.length > 0).map(([name, tests]) => `Failed in ${name}:\n${block(tests.join("\n"))}`),
    ...(notRun.length > 0 ? [`Not run, because something before it failed: ${notRun.join(", ")}`] : []),
    ...Object.entries(result?.passed ?? {}).filter(([at]) => at !== commit).map(([at, names]) => `Not run again, because it passed at ${short(at)} and nothing since can reach it: ${inShort(names)}`),
    ...(gone.length > 0 ? [`Failed in an earlier check of this joint change, and not in this one:\n${gone.map(one => `- ${keyOf(one)}, at ${short(one.commit)}${one.is === "held" ? `, red because ${one.why}` : ""}`).join("\n")}`] : []),
    ...(late === undefined ? ["Nobody could read which tests have failed by chance before, so none was allowed to."]
      : late.length > 0 ? [`Failed by chance, and nobody repaired it in time:\n${late.map(one => `- ${one}`).join("\n")}`] : []),
    ...(silent.length > 0 ? [`Passed, but not by a test that ran: ${silent.join(", ")}`] : []),
    ...(leftOut ? [`Not run here:\n${block(leftOut)}`] : []),
  ].join("\n\n").replaceAll(homedir(), "~").replaceAll("<!--", "<! --");
  console.log(`\n${text}\n`);
  const body = result ? `${text.slice(0, 30_000)}\n\n${hidden(fitting(result))}` : text.slice(0, 60_000);

  const line = chance.length > 0 && good ? `${how[0].toUpperCase()}${how.slice(1)}. ${numbers}` : numbers;
  const url = isHere ? putAsCheck(computer, commit, good, line, body)
    : JSON.parse(again(() => gh("api", `repos/{owner}/{repo}/commits/${commit}/comments`, "-f", `body=${body}`))).html_url;
  again(() => gh("api", `repos/{owner}/{repo}/statuses/${commit}`, "-f", `context=${statusOf(computer)}`,
    "-f", `state=${good ? "success" : "failure"}`, "-f", `description=${line}`, "-f", `target_url=${url}`));
  withoutResult = undefined;
  console.log(`Written down: ${url}`);
  if (!good) process.exitCode = 1;
}

/** A job of GitHub may write no comment unless it may also push, so its result is the text of a check. */
function putAsCheck(computer, commit, good, numbers, body) {
  const { id } = JSON.parse(again(() => gh("api", "repos/{owner}/{repo}/check-runs", "-f", `name=Details of ${statusOf(computer)}`, "-f", `head_sha=${commit}`,
    "-f", `conclusion=${good ? "success" : "failure"}`, "-f", `output[title]=${numbers}`, "-f", "output[summary]=What join.mjs merge reads", "-f", `output[text]=${body}`)));
  return `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/runs/${id}`;
}

const isComplete = ({ what, passed, failed, notRun, elsewhere = [] }) =>
  Object.values(passed).flat().length > 0 && Object.keys(failed).length + notRun.length + (Object.values(BOTH).includes(what) ? 0 : elsewhere.length) === 0;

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
  const parts = joinedIn(commit);
  if (parts.length === 0) refuse(`${branch} has no pull requests that next does not have.`);
  const contains = [
    ...parts.map(([, number, title]) => `#${number}: ${title}`),
    ...alongWith(commit, parts.map(([, number]) => Number(number)), openPulls()).map(one => `${one} (came along with another)`),
  ];
  const said = JSON.parse(gh("api", `repos/{owner}/{repo}/commits/${commit}/comments?per_page=100`)).map(one => one.body.replace(HIDDEN(), ""));
  const linux = saidOf(commit, COMPUTERS.linux).halves ? Object.values(HALVES) : [COMPUTERS.linux];
  const results = [COMPUTERS.darwin, ...linux].flatMap((one) => {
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

/** What the halves of a commit say together, for github/checks.mjs. */
function halves(commit) {
  if (!/^[0-9a-f]{40}$/.test(commit ?? "")) refuse("Name the whole ID of a commit.");
  const { status } = saidOf(commit, COMPUTERS.linux);
  console.log(JSON.stringify({ state: status?.state ?? "pending", says: status?.description ?? "" }));
}

/**
 * Whether `next` is really broken, by the last commit of it with a result. A joint commit that the whole passed on is
 * good before GitHub has looked at it once more, if `next` is exactly that.
 */
function redNext() {
  for (const at of git("rev-list", "--first-parent", "-n", "30", "origin/next").split("\n")) {
    const status = lastLinux(statusesOf(at).filter(one => one.state !== "success" || one.description.startsWith(PASSED_THE_WHOLE)));
    if (status?.state === "failure") return status.description.startsWith(ONLY_BY_CHANCE) ? undefined : { at, says: status.description };
    if (status) return undefined;
    const [, joint] = git("rev-parse", `${at}^@`).split("\n");
    if (joint && git("rev-parse", `${joint}^{tree}`) === git("rev-parse", `${at}^{tree}`) && saidOf(joint, COMPUTERS.linux).status?.state === "success") return undefined;
  }
  console.log("Nobody knows whether next is red: none of its last 30 commits has a result.");
}

function merge(number, flag, how) {
  if (!/^\d+$/.test(number ?? "")) refuse("Name the number of the pull request.");
  if (flag !== undefined && !(flag === "--repairs" && how?.trim())) refuse('After the number, merge only takes --repairs "<how this repairs next>".');
  const look = () => JSON.parse(gh("pr", "view", number, "--json", "state,isDraft,baseRefName,headRefName,headRefOid"));
  const { state, isDraft, baseRefName, headRefName, headRefOid } = look();
  if (state !== "OPEN" || isDraft) refuse(`#${number} is ${isDraft ? "a draft" : state.toLowerCase()}.`);
  if (baseRefName !== "next" || !headRefName.startsWith("train/")) refuse(`#${number} goes from ${headRefName} into ${baseRefName}. This only merges train/… into next.`);
  if (branches()[headRefName] !== headRefOid) refuse(`${headRefName} has moved on from ${short(headRefOid)}.`);
  fetch(headRefOid);
  const red = redNext();
  if (red && !how) refuse(`next is red at ${short(red.at)}, and that is real: ${red.says}. Nothing else merges until it is repaired or taken back. If this does that, say how: merge ${number} --repairs "<how>"`);
  if (red && !isBefore(red.at, headRefOid)) refuse(`#${number} does not contain ${short(red.at)}, where next is red, so its check says nothing about that. Join it anew.`);
  const failures = [], once = new Map();
  for (const computer of Object.values(COMPUTERS)) {
    const { name, runs } = computer;
    const { status, result, halves } = saidOf(headRefOid, computer);
    const missing = halves?.find(one => one.status?.state !== "success");
    if (missing) refuse(`${name} ${missing.status && missing.status.state !== "pending" ? "did not pass" : "has no result of"} ${missing.runs} for ${short(headRefOid)}, and only both halves are the whole.`);
    if (halves && status.state !== "success") refuse(`The two halves are not the whole for ${short(headRefOid)}. ${status.description}. Check it again.`);
    if (status?.state !== "success") refuse(`${name} ${status ? "did not pass" : "has no result of"} ${runs} for ${short(headRefOid)}.`);
    if (!result || !isComplete(result)) refuse(`${name} does not say of every step of ${runs} that it passed for ${short(headRefOid)}. Check it again.`);
    const [first] = unproven(result, computer);
    if (first) refuse(`${name} says that "${first.name}" passed at ${short(first.at)}, but no result there says that it ran. Check it again with --whole.`);
    console.log(`${name}, ${runs}: ${status.description}`);
    for (const [at, names] of Object.entries(result.passed)) if (at !== headRefOid) console.log(`  Passed at ${short(at)}, and nothing since can reach it: ${inShort(names)}`);
    failures.push(...failedIn(result));
    for (const key of new Set(byChance(result.again ?? []).map(keyOf))) {
      if (once.has(key)) refuse(`${key} failed once on ${once.get(key)} and once on ${name}, so not once. It has to be repaired first.`);
      once.set(key, name);
    }
  }
  const since = git("rev-list", "--count", "--no-merges", `${headRefOid}..origin/next`);
  if (since !== "0") console.log(`next got ${since} commits meanwhile, which nobody tested together with this.`);
  if (byChance(failures).length > 0) keepOthers(headRefOid, branches());
  sayChance(number, byChance(failures));
  if (red) gh("pr", "comment", number, "--body", `next was red at ${short(red.at)}: ${red.says}. This merges all the same, because it repairs that, says whoever merges: ${how}`);
  gh("pr", "merge", number, "--merge", "--match-head-commit", headRefOid);
  if (look().state !== "MERGED") refuse(`GitHub took the order, but #${number} is not merged yet. Look there.`);
  console.log(`#${number} is merged at ${short(headRefOid)}.`);
  const folder = join(home, headRefName.slice("train/".length));
  if (existsSync(folder)) console.log(`Its worktree can go: git worktree remove ${folder}`);
}

/** Nothing merges with a test that failed once before that has its issue, and before the pull request says so. */
function sayChance(number, failures) {
  if (failures.length === 0) return;
  const issues = readIssues(gh), chance = failures.filter(one => one.is === "chance");
  for (const one of chance) {
    const before = openBefore(issues, one);
    if (before) refuse(`${keyOf(one)} failed by chance, and it did before, see #${before.number}. That one has to be repaired first.`);
  }
  const line = ({ key, url }) => `- ${key}: ${url}\n  ${failures.find(one => keyOf(one) === key).first}`;
  const [once, held] = [chance, failures.filter(one => one.is === "held" && !chance.some(other => keyOf(other) === keyOf(one)))].map(some => some.length > 0 ? putDown(gh, issues, some).map(line).join("\n") : "");
  const text = passedWith(chance), says = [
    ...(once ? [`${text[0].toUpperCase()}${text.slice(1)}. Each ran again beside itself, and passed every time:\n\n${once}`] : []),
    ...(held ? [`Failed in an earlier check, which stayed red, and not in the last one:\n\n${held}`] : []),
  ].join("\n\n");
  gh("pr", "comment", number, "--body", says);
  console.log(says);
}

/** What failed by chance on a commit, in the result of a joint check or in what GitHub's check of `next` left there. */
function chance(given) {
  const commit = given === "next" ? branches().next : given;
  if (!/^[0-9a-f]{40}$/.test(commit ?? "")) refuse("Name the whole ID of a commit, or next.");
  const { check_runs } = JSON.parse(again(() => gh("api", `repos/{owner}/{repo}/commits/${commit}/check-runs?check_name=${encodeURIComponent(CHANCE)}&per_page=100`)));
  const others = check_runs.flatMap(({ output }) => JSON.parse(HIDDEN("again").exec(output?.text ?? "")?.[1] ?? "[]"));
  const failures = [...Object.values(COMPUTERS).flatMap(one => byChance(saidOf(commit, one).result?.again ?? [])), ...others];
  const issues = readIssues(gh);
  for (const { key, url } of putDown(gh, issues, failures)) console.log(`${key}: ${url}`);
  if (failures.length === 0) console.log(`No test failed by chance at ${short(commit)}.`);
  const late = overdue(issues);
  if (late.length > 0) console.log(`Nobody repaired in time:\n${late.map(one => `  ${one}`).join("\n")}`);
}

const [what, ...given] = process.argv.slice(2);
const command = new Map(Object.entries({ status, make, check, halves, open, merge, chance })).get(what);
try {
  if (!command) refuse("Usage: node scripts/join.mjs status | make <name> <number…> | check <name> [--whole] | open <name> [more text] | merge <number> [--repairs "<how>"] | chance <commit or next>");
  await command(...given);
} catch (error) {
  const late = error.code === "ETIMEDOUT" ? "It took longer than a minute." : "";
  console.error(error instanceof Refused ? error.message : [error.message, late].filter(Boolean).join("\n"));
  process.exitCode = error instanceof Refused ? error.code : 1;
  withoutResult?.();
}
