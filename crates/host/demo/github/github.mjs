// The demo's GitHub: one pull request in a file, and nobody is asked over the network.
// It takes the place of the github.mjs of kinds/pull-request, and everything else of that kind is the real one.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import * as bot from "./bot.mjs";

// Not beside this one: a new file of a kind would ask for the owner's yes again.
const file = new URL("../../github.json", import.meta.url);
const HOST = "github.com";
const AT = "https://github.com/tide/timer/pull/12";
const HEAD = "7b1e0c64d2f95a83b6c1de4f0a92873c5d6e4f10";

export class Refused extends Error {}
export const signedIn = (host) => host === HOST;
export const signIn = () => "The demo knows only one pull request, at https://github.com/tide/timer/pull/12.";

const people = { mira: 4101, jo: 4102, "tide-bot": 4103, you: 4100 };
const actor = (login) => ({ __typename: "User", login, databaseId: people[login] });
const minutes = (n, from = Date.now()) => new Date(from - n * 60_000).toISOString();

function begin() {
  const line = (id, by, ago, body, more = {}) => ({ fullDatabaseId: String(id), by, body, at: minutes(ago), ...more });
  return {
    began: Date.now(), state: "OPEN", isDraft: false, asked: ["jo"], next: 9100,
    reviews: [{ id: 7001, by: "mira", state: "CHANGES_REQUESTED", body: "Nearly there. One case is missing.", at: minutes(54) }],
    comments: [line(8001, "jo", 47, "Tried it on my phone with a loaf of bread, 1:20:00. Looks right.")],
    threads: [
      { id: "T1", path: "src/duration.js", line: 5, isResolved: false, comments: [line(9001, "mira", 55, "What happens at exactly one hour? 3600 seconds is not in the tests.")] },
      { id: "T2", path: "README.md", line: 9, isResolved: true, comments: [line(9002, "mira", 55, "`twoDigits` is missing here."), line(9003, "you", 50, "Added.", { replyTo: "9002" })] },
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

/** The checks go on by themselves, so there is something to see happen. */
const RUNS = 60_000;

function pullRequest(all) {
  const ready = Date.now() - all.began > RUNS;
  const whole = (nodes) => ({ totalCount: nodes.length, pageInfo: { hasNextPage: false, hasPreviousPage: false, endCursor: null }, nodes });
  const check = (name, says, done = true) => ({
    name, status: done ? "COMPLETED" : "IN_PROGRESS", conclusion: done ? "SUCCESS" : null, isRequired: true, detailsUrl: `${AT}/checks`, url: `${AT}/checks`,
    startedAt: minutes(0, all.began), completedAt: done ? minutes(-1, all.began) : null,
    checkSuite: { app: { databaseId: 15368, name: "GitHub Actions" }, workflowRun: { runNumber: 31, event: "pull_request", workflow: { databaseId: 1, name: says } } },
  });
  const said = ({ fullDatabaseId, by, body, at, replyTo }, where) => ({
    fullDatabaseId, state: "SUBMITTED", isMinimized: false, body, url: `${AT}#${where}${fullDatabaseId}`, createdAt: at, publishedAt: at, author: actor(by), viewerDidAuthor: by === "you",
    originalCommit: { oid: HEAD }, replyTo: replyTo ? { fullDatabaseId: replyTo } : null,
  });
  const review = ({ id, by, state, body, at }) => ({ fullDatabaseId: String(id), state, body, url: `${AT}#pullrequestreview-${id}`, createdAt: at, submittedAt: at, authorCanPushToRepository: true, commit: { oid: HEAD }, author: actor(by) });
  const newest = [...new Map(all.reviews.map((review) => [review.by, review])).values()];
  const wanted = newest.some(({ state }) => state === "CHANGES_REQUESTED");
  const approved = !wanted && newest.some(({ state }) => state === "APPROVED");
  const open = all.threads.some(({ isResolved }) => !isResolved);
  const merges = all.state !== "OPEN" ? "UNKNOWN" : all.isDraft ? "DRAFT" : ready && approved && !open ? "CLEAN" : "BLOCKED";
  return {
    id: "PR_demo", number: 12, title: "Show hours in long durations", url: AT, state: all.state, isDraft: all.isDraft, headRefOid: HEAD, headRefName: "orchard/show-hours", baseRefName: "main", isCrossRepository: false,
    body: "A timer of an hour and more shows hours.\n\n- 3725 seconds show as `1:02:05`\n- 3599 seconds still show as `59:59`",
    createdAt: minutes(60, all.began), additions: 19, deletions: 3, changedFiles: 3, mergeable: "MERGEABLE", mergeStateStatus: merges, isInMergeQueue: false, isMergeQueueEnabled: false,
    reviewDecision: wanted ? "CHANGES_REQUESTED" : approved ? "APPROVED" : "REVIEW_REQUIRED",
    author: actor("you"), headRepositoryOwner: { login: "tide" },
    repository: { nameWithOwner: "tide/timer", defaultBranchRef: { name: "main" }, mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: false, viewerDefaultMergeMethod: "SQUASH" },
    baseRef: { branchProtectionRule: { requiredStatusChecks: ["Tests", "README names every function"].map((context) => ({ context, app: null })) }, refUpdateRule: null, rules: whole([]), compare: { behindBy: 0 } },
    autoMergeRequest: null, mergeQueueEntry: null, labels: { nodes: [{ name: "timer" }] },
    asked: whole(all.asked.map((login) => ({ __typename: "ReviewRequestedEvent", createdAt: minutes(58, all.began), requestedReviewer: { __typename: "User", login } }))),
    reviewRequests: whole(all.asked.map((login) => ({ asCodeOwner: false, requestedReviewer: { login } }))),
    comments: whole(all.comments.map((one) => said(one, "issuecomment-"))),
    reviews: whole(all.reviews.map(review)),
    opinions: whole(newest.map(review)),
    threads: whole(all.threads.map(({ id, path, line, isResolved, comments }) => ({ id, path, line, isResolved, isOutdated: false, originalLine: line, originalStartLine: null, diffSide: "RIGHT", comments: whole(comments.map((one) => said(one, "discussion_r"))) }))),
    files: whole([["src/duration.js", 9, 2], ["tests/tide.test.js", 9, 1], ["README.md", 1, 0]].map(([path, additions, deletions]) => ({ path, changeType: "MODIFIED", additions, deletions }))),
    potentialMergeCommit: null,
    statusCheckRollup: { commit: { checkSuites: whole([]) }, contexts: whole([check("README names every function", "Checks"), check("Tests", "Checks", ready)]) },
  };
}

export async function graphql(_host, query, { id, owner, name, number }) {
  if (bot.knows({ id, owner, name })) return { ...bot.graphql(query, { id, number }, pullRequest(begin())), hidden: new Set() };
  const all = read();
  const hidden = new Set();
  if (query.startsWith("mutation")) {
    write({ ...all, isDraft: false });
    return { hidden };
  }
  const node = pullRequest(all);
  if (number !== undefined) return { repository: { pullRequest: number === 12 ? node : null }, hidden };
  // The kind reads the same comments under this name when it looks for its own.
  return { viewer: { login: "you" }, node: { ...node, reviewThreads: node.threads }, hidden };
}

export async function send(_host, method, path, body) {
  const atAcme = bot.send(method, path, body);
  if (atAcme) return atAcme;
  const all = read();
  const [, place, id, part] = path.match(/^\/repos\/tide\/timer\/(issues|pulls)\/(comments|12)(?:\/(.+))?$/) ?? [];
  if (!place) throw new Refused("GitHub does not show it.");
  if (method === "GET") {
    const first = all.threads.flatMap(({ comments }) => comments).find(({ fullDatabaseId }) => fullDatabaseId === part);
    if (!first) throw new Refused("GitHub does not show it.");
    return { id: Number(part), pull_request_url: `${AT.replace("/pull/", "/pulls/")}`, ...(first.replyTo && { in_reply_to_id: Number(first.replyTo) }) };
  }
  const said = { fullDatabaseId: String(all.next++), by: "you", body: body.body, at: minutes(0) };
  const done = () => { write(all); return { id: Number(said.fullDatabaseId) }; };
  if (part === "comments") return all.comments.push(said), done();
  const [, first] = part?.match(/^comments\/(\d+)\/replies$/) ?? [];
  if (first) {
    const thread = all.threads.find(({ comments }) => comments.some(({ fullDatabaseId }) => fullDatabaseId === first));
    thread.comments.push({ ...said, replyTo: first });
    // Mira is quick, so the owner sees what an answer sets off.
    thread.isResolved = true;
    all.reviews.push({ id: all.next++, by: "mira", state: "APPROVED", body: "Thank you, that was all.", at: minutes(0) });
    return done();
  }
  if (part === "requested_reviewers") {
    const who = body.reviewers?.[0];
    if (!Object.hasOwn(people, who)) throw new Refused("GitHub refused it: Reviews may only be requested from collaborators.");
    all.asked = [...new Set([...all.asked, who])];
    write(all);
    return { requested_reviewers: all.asked.map((login) => ({ login })), requested_teams: [] };
  }
  if (part === "merge") {
    if (body.sha !== HEAD) throw new Refused("GitHub refused it: Head branch was modified.");
    write({ ...all, state: "MERGED" });
    return { sha: "c0ffee5a11d0b7e2" };
  }
  if (method === "PATCH") write({ ...all, state: "CLOSED" });
  return {};
}
