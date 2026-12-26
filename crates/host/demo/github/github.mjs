// The demo's GitHub: a few pull requests in a file, and nobody is asked over the network.
// It takes the place of the github.mjs of kinds/pull-request, and everything else of that kind is the real one.
// Orchard's own questions to `gh` come here too, from gh.mjs beside the scripts.
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as bot from "./bot.mjs";

// Not beside this one: a new file of a kind would ask for the owner's yes again.
const file = new URL("../../github.json", import.meta.url);
const HOST = "github.com";
const TIMER = "tide/timer";
const CRUMB = "tide/crumb";
/** Its files are really there. Of tide/timer there is only what the page shows. */
const files = fileURLToPath(new URL(`../../scripts/upstreams/${HOST}/${CRUMB}.git`, import.meta.url));

export class Refused extends Error {}
export const signedIn = (host) => host === HOST;
export const signIn = () => `The demo knows only the pull requests of ${TIMER} and ${CRUMB} at https://${HOST}.`;

const people = { mira: 4101, jo: 4102, "tide-bot": 4103, sam: 4104, you: 4100 };
const actor = (login) => ({ __typename: "User", login, databaseId: people[login] });
const minutes = (n, from = Date.now()) => new Date(from - n * 60_000).toISOString();
const link = ({ repository, number }) => `https://${HOST}/${repository}/pull/${number}`;
const line = (id, by, ago, body, more = {}) => ({ fullDatabaseId: String(id), by, body, at: minutes(ago), ...more });

/** The checks go on by themselves, so there is something to see happen. */
const opened = { began: Date.now(), pushed: Date.now(), state: "OPEN", isDraft: false, asked: [], labels: [], reviews: [], comments: [], threads: [], checks: [{ name: "Tests", runs: 5_000 }] };

function begin() {
  return {
    next: 9100,
    pulls: [
      {
        ...opened, repository: TIMER, number: 12, by: "you", title: "Show hours in long durations", head: "orchard/show-hours", base: "main",
        body: "A timer of an hour and more shows hours.\n\n- 3725 seconds show as `1:02:05`\n- 3599 seconds still show as `59:59`",
        sha: "7b1e0c64d2f95a83b6c1de4f0a92873c5d6e4f10", files: [["src/duration.js", 9, 2], ["tests/tide.test.js", 9, 1]],
        began: Date.now() - 60 * 60_000, asked: ["jo"], labels: ["timer"], needsReview: true,
        // The same one fails in Orchard.
        checks: [{ name: "README names every function", fails: true, runs: 0 }, { name: "Tests", runs: 60_000, isRequired: true }],
        reviews: [{ id: 7001, by: "mira", state: "CHANGES_REQUESTED", body: "Nearly there. One case is missing.", at: minutes(54) }],
        comments: [line(8001, "jo", 47, "Tried it on my phone with a loaf of bread, 1:20:00. Looks right.")],
        threads: [
          { id: "T1", path: "src/duration.js", line: 5, isResolved: false, comments: [line(9001, "mira", 55, "What happens at exactly one hour? 3600 seconds is not in the tests.")] },
          { id: "T2", path: "src/duration.js", line: 2, isResolved: true, comments: [line(9002, "mira", 55, "The README does not name `twoDigits`, so that check fails."), line(9003, "you", 50, "The README gets a pull request of its own.", { replyTo: "9002" })] },
        ],
      },
      {
        ...opened, repository: CRUMB, number: 7, by: "sam", fork: "sam/crumb", title: "Name the flour in ounces too", head: "ounces", base: "main",
        body: "Our scale at home has only ounces.\n\n- 100 grams show as `3.5 oz`",
        began: Date.now() - 26 * 60 * 60_000, pushed: Date.now() - 26 * 60 * 60_000,
      },
    ],
  };
}

function read() {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const all = begin();
    write(all);
    return all;
  }
}
function write(all) {
  const next = new URL("../../github.json.next", import.meta.url);
  writeFileSync(next, JSON.stringify(all));
  renameSync(next, file);
}

function git(...args) {
  const nobody = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const by = Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((who) => [[`GIT_${who}_NAME`, "you"], [`GIT_${who}_EMAIL`, "you@example.com"]]));
  try {
    return execFileSync("git", ["--git-dir", files, ...args], { env: { PATH: process.env.PATH, ...nobody, ...by }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    throw new Refused(`GitHub refused it: git ${args[0]} did not work.`);
  }
}
const newest = (pull) => pull.sha ?? git("rev-parse", pull.fork ? `refs/pull/${pull.number}/head` : `refs/heads/${pull.head}`);
const target = (pull) => (pull.merged ? pull.merged.before : `refs/heads/${pull.base}`);

function filesOf(pull) {
  if (pull.files) return pull.files.map(([path, additions, deletions]) => ({ path, additions, deletions }));
  const lines = git("diff", "--numstat", "--no-renames", `${target(pull)}...${newest(pull)}`).split("\n").filter(Boolean);
  return lines.map((line) => line.split("\t")).map(([added, removed, path]) => ({ path, additions: Number(added), deletions: Number(removed) }));
}

const whole = (nodes) => ({ totalCount: nodes.length, pageInfo: { hasNextPage: false, hasPreviousPage: false, endCursor: null }, nodes });

/** As the question of the kind names everything. */
function forTheKind(pull) {
  const url = link(pull);
  const oid = newest(pull);
  const done = ({ runs }) => Date.now() - pull.pushed >= runs;
  const check = (one) => ({
    name: one.name, status: done(one) ? "COMPLETED" : "IN_PROGRESS", conclusion: done(one) ? (one.fails ? "FAILURE" : "SUCCESS") : null, isRequired: Boolean(one.isRequired), detailsUrl: `${url}/checks`, url: `${url}/checks`,
    startedAt: minutes(0, pull.pushed), completedAt: done(one) ? new Date(pull.pushed + one.runs).toISOString() : null,
    checkSuite: { app: { databaseId: 15368, name: "GitHub Actions" }, workflowRun: { runNumber: 31, event: "pull_request", workflow: { databaseId: 1, name: "Checks" } } },
  });
  const said = ({ fullDatabaseId, by, body, at, replyTo }, where) => ({
    fullDatabaseId, state: "SUBMITTED", isMinimized: false, body, url: `${url}#${where}${fullDatabaseId}`, createdAt: at, publishedAt: at, author: actor(by), viewerDidAuthor: by === "you",
    originalCommit: { oid }, replyTo: replyTo ? { fullDatabaseId: replyTo } : null,
  });
  const review = ({ id, by, state, body, at }) => ({ fullDatabaseId: String(id), state, body, url: `${url}#pullrequestreview-${id}`, createdAt: at, submittedAt: at, authorCanPushToRepository: true, commit: { oid }, author: actor(by) });
  const words = [...new Map(pull.reviews.map((review) => [review.by, review])).values()];
  const wanted = words.some(({ state }) => state === "CHANGES_REQUESTED");
  const approved = !wanted && words.some(({ state }) => state === "APPROVED");
  const open = pull.threads.some(({ isResolved }) => !isResolved);
  const waits = pull.checks.some((one) => one.isRequired && (one.fails || !done(one)));
  const blocked = waits || open || wanted || (pull.needsReview && !approved);
  const unstable = pull.checks.some((one) => one.fails || !done(one));
  const merges = pull.state !== "OPEN" ? "UNKNOWN" : pull.isDraft ? "DRAFT" : blocked ? "BLOCKED" : unstable ? "UNSTABLE" : "CLEAN";
  const changed = filesOf(pull);
  const sum = (what) => changed.reduce((all, one) => all + one[what], 0);
  const required = pull.checks.filter(({ isRequired }) => isRequired).map(({ name }) => ({ context: name, app: null }));
  return {
    id: idOf(pull), number: pull.number, title: pull.title, url, state: pull.state, isDraft: pull.isDraft, headRefOid: oid, headRefName: pull.head, baseRefName: pull.base, isCrossRepository: Boolean(pull.fork),
    body: pull.body, createdAt: minutes(0, pull.began), additions: sum("additions"), deletions: sum("deletions"), changedFiles: changed.length, mergeable: "MERGEABLE", mergeStateStatus: merges, isInMergeQueue: false, isMergeQueueEnabled: false,
    reviewDecision: wanted ? "CHANGES_REQUESTED" : approved ? "APPROVED" : pull.needsReview ? "REVIEW_REQUIRED" : null,
    author: actor(pull.by), headRepositoryOwner: { login: (pull.fork ?? pull.repository).split("/")[0] },
    repository: { nameWithOwner: pull.repository, defaultBranchRef: { name: "main" }, mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: false, viewerDefaultMergeMethod: "SQUASH" },
    baseRef: { branchProtectionRule: { requiredStatusChecks: required }, refUpdateRule: null, rules: whole([]), compare: { behindBy: pull.files ? 0 : Number(git("rev-list", "--count", target(pull), `^${oid}`)) } },
    autoMergeRequest: null, mergeQueueEntry: null, labels: { nodes: pull.labels.map((name) => ({ name })) },
    asked: whole(pull.asked.map((login) => ({ __typename: "ReviewRequestedEvent", createdAt: minutes(-120, pull.began), requestedReviewer: { __typename: "User", login } }))),
    reviewRequests: whole(pull.asked.map((login) => ({ asCodeOwner: false, requestedReviewer: { login } }))),
    comments: whole(pull.comments.map((one) => said(one, "issuecomment-"))),
    reviews: whole(pull.reviews.map(review)),
    opinions: whole(words.map(review)),
    threads: whole(pull.threads.map(({ id, path, line, isResolved, comments }) => ({ id, path, line, isResolved, isOutdated: false, originalLine: line, originalStartLine: null, diffSide: "RIGHT", comments: whole(comments.map((one) => said(one, "discussion_r"))) }))),
    files: whole(changed.map((one) => ({ ...one, changeType: "MODIFIED" }))),
    potentialMergeCommit: null,
    statusCheckRollup: { commit: { checkSuites: whole([]) }, contexts: whole(pull.checks.map(check)) },
  };
}
const idOf = ({ repository, number }) => `PR_${repository.replace("/", "_")}_${number}`;

export async function graphql(_host, query, { id, owner, name, number }) {
  if (bot.knows({ id, owner, name })) return { ...bot.graphql(query, { id, number }, forTheKind(begin().pulls[0])), hidden: new Set() };
  const all = read();
  const hidden = new Set();
  const pull = all.pulls.find((one) => (id ? idOf(one) === id : one.repository === `${owner}/${name}` && one.number === number));
  if (!id) return { repository: { pullRequest: pull ? forTheKind(pull) : null }, hidden };
  if (query.startsWith("mutation")) {
    pull.isDraft = false;
    write(all);
    return { hidden };
  }
  const node = forTheKind(pull);
  // The kind reads the same comments under this name when it looks for its own.
  return { viewer: { login: "you" }, node: { ...node, reviewThreads: node.threads }, hidden };
}

/** As one commit on top of the target branch, whatever way was asked for. */
function merge(pull) {
  if (pull.sha) return { sha: "c0ffee5a11d0b7e2" };
  const before = git("rev-parse", target(pull));
  const [tree] = git("merge-tree", "--write-tree", before, newest(pull)).split("\n");
  const sha = git("commit-tree", tree, "-p", before, "-m", `${pull.title} (#${pull.number})`);
  git("update-ref", `refs/heads/${pull.base}`, sha, before);
  return { before, sha };
}

function begun({ title, body, head, base, draft }) {
  const all = read();
  const numbers = all.pulls.filter(({ repository }) => repository === CRUMB).map(({ number }) => number);
  const pull = { ...opened, pushed: Date.now(), repository: CRUMB, number: Math.max(...numbers) + 1, by: "you", title, body, head, base, isDraft: Boolean(draft) };
  const shown = forOrchard(pull);
  all.pulls.push(pull);
  write(all);
  return shown;
}

export async function send(_host, method, path, body) {
  if (method === "POST" && path === `/repos/${CRUMB}/pulls`) return begun(body);
  const atAcme = bot.send(method, path, body);
  if (atAcme) return atAcme;
  const all = read();
  const [, repository, place, id, part] = path.match(/^\/repos\/([^/]+\/[^/]+)\/(issues|pulls)\/(comments|\d+)(?:\/(.+))?$/) ?? [];
  const pulls = all.pulls.filter((one) => one.repository === repository);
  if (method === "GET" && place && id === "comments") {
    const about = (pull) => pull.threads.flatMap(({ comments }) => comments).find(({ fullDatabaseId }) => fullDatabaseId === part);
    const pull = pulls.find(about);
    if (!pull) throw new Refused("GitHub does not show it.");
    const { replyTo } = about(pull);
    return { id: Number(part), pull_request_url: link(pull).replace("/pull/", "/pulls/"), ...(replyTo && { in_reply_to_id: Number(replyTo) }) };
  }
  const pull = pulls.find(({ number }) => String(number) === id);
  if (!pull) throw new Refused("GitHub does not show it.");
  const said = { fullDatabaseId: String(all.next++), by: "you", body: body.body, at: minutes(0) };
  const done = () => { write(all); return { id: Number(said.fullDatabaseId) }; };
  if (part === "comments") return pull.comments.push(said), done();
  const [, first] = part?.match(/^comments\/(\d+)\/replies$/) ?? [];
  if (first) {
    const thread = pull.threads.find(({ comments }) => comments.some(({ fullDatabaseId }) => fullDatabaseId === first));
    thread.comments.push({ ...said, replyTo: first });
    // Mira is quick, so the owner sees what an answer sets off.
    thread.isResolved = true;
    pull.reviews.push({ id: all.next++, by: "mira", state: "APPROVED", body: "Thank you, that was all.", at: minutes(0) });
    return done();
  }
  if (part === "requested_reviewers") {
    const who = body.reviewers?.[0];
    if (!Object.hasOwn(people, who)) throw new Refused("GitHub refused it: Reviews may only be requested from collaborators.");
    pull.asked = [...new Set([...pull.asked, who])];
    write(all);
    return { requested_reviewers: pull.asked.map((login) => ({ login })), requested_teams: [] };
  }
  if (part === "merge") {
    if (body.sha !== newest(pull)) throw new Refused("GitHub refused it: Head branch was modified.");
    pull.merged = { at: minutes(0), ...merge(pull) };
    pull.state = "MERGED";
    write(all);
    return { sha: pull.merged.sha };
  }
  if (method === "PATCH") {
    pull.state = "CLOSED";
    write(all);
  }
  return {};
}

const forOrchard = (pull) => ({
  number: pull.number, node_id: idOf(pull), html_url: link(pull), draft: pull.isDraft, state: pull.state === "OPEN" ? "open" : "closed", title: pull.title, body: pull.body, user: { login: pull.by },
  merged_at: pull.merged?.at ?? null, merge_commit_sha: pull.merged?.sha ?? null,
  head: { sha: newest(pull), ref: pull.head, repo: { full_name: pull.fork ?? pull.repository } },
  base: { ref: pull.base, repo: { full_name: pull.repository } },
});

/** What `gh api` answers to Orchard itself. */
export function rest(method, path, query, body) {
  if (path === "user") return { login: "you", id: people.you };
  if (path === `repos/${CRUMB}`) return { full_name: CRUMB, private: true, visibility: "private", archived: false, permissions: { push: true } };
  const [, number, commits] = path.match(new RegExp(`^repos/${CRUMB}/pulls(?:/(\\d+)(/commits)?)?$`)) ?? [];
  const isPlace = path.startsWith(`repos/${CRUMB}/pulls`);
  const all = read();
  const pulls = all.pulls.filter(({ repository }) => repository === CRUMB);
  if (isPlace && !number && method === "GET") {
    return pulls.filter((pull) => `${(pull.fork ?? pull.repository).split("/")[0]}:${pull.head}` === query.head).map(forOrchard);
  }
  if (isPlace && !number && method === "POST") return begun(body);
  const pull = pulls.find((one) => String(one.number) === number);
  if (!pull) throw new Refused("Not Found (HTTP 404)");
  if (commits) return git("rev-list", "--reverse", `${target(pull)}..${newest(pull)}`).split("\n").map((sha) => ({ sha }));
  return forOrchard(pull);
}
