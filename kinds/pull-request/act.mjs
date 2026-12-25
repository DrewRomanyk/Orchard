// Changes something at GitHub. Each action looks first, and has GitHub compare what GitHub can compare.
import { graphql, Refused, send } from "./github.mjs";

const NOW = `id number state isDraft headRefOid baseRefName isInMergeQueue isMergeQueueEnabled mergeStateStatus
  repository { nameWithOwner mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed viewerDefaultMergeMethod }`;
const ask = async (host, id, what) => (await graphql(host, `query($id: ID!) { node(id: $id) { ... on PullRequest { ${what} } } }`, { id })).node;

const WHY_NOT = {
  BEHIND: "The repository wants it to take in the newest changes of its target branch first.",
  BLOCKED: "The repository does not allow it yet. A check or an approval is missing, or a conversation is open.",
  DIRTY: "It has conflicts with its target branch. Somebody has to solve them first.",
  DRAFT: "It is still a draft.",
  UNKNOWN: "GitHub is still finding out if it can be merged. Try again in a minute.",
};

export function methods({ squashMergeAllowed, mergeCommitAllowed, rebaseMergeAllowed }) {
  return [squashMergeAllowed && "squash", mergeCommitAllowed && "merge", rebaseMergeAllowed && "rebase"].filter(Boolean);
}

/** Stands before each comment. GitHub shows it to nobody, and it proves later which operation wrote the comment. */
const mark = (operation) => `<!-- orchard:${operation} -->\n`;
export const unmark = (text) => text.replace(/^<!-- orchard:[\w.-]+ -->\n/, "");

let written = false;
function write(...request) {
  written = true;
  return send(...request);
}

function mutate(...request) {
  written = true;
  return graphql(...request);
}

function no(why) {
  throw new Refused(why);
}

const actions = {
  async comment({ host, pr, path, text, operation }) {
    const { id } = await write(host, "POST", `${path}/issues/${pr.number}/comments`, { body: mark(operation) + text });
    return { says: "The comment is there.", entry: `comment-${id}` };
  },

  async answer({ host, pr, path, comment, text, operation }) {
    const number = comment.match(/^line-(\d+)$/)?.[1] ?? no("Only a comment on a line of a file can be answered here. Its ID begins with line-.");
    const first = await send(host, "GET", `${path}/pulls/comments/${number}`);
    if (!first.pull_request_url.endsWith(`/pulls/${pr.number}`)) no("This comment belongs to another pull request.");
    // GitHub takes no answer to an answer, only one to the first comment.
    const { id } = await write(host, "POST", `${path}/pulls/${pr.number}/comments/${first.in_reply_to_id ?? first.id}/replies`, { body: mark(operation) + text });
    return { says: "The answer is there.", entry: `line-${id}` };
  },

  async ask_review({ host, pr, path, who }) {
    if (pr.state !== "OPEN") no("It is not open any more, so nobody can be asked.");
    const [owner] = pr.repository.nameWithOwner.split("/");
    const [organization, team, ...rest] = who.split("/");
    if (who.includes("/") && (organization.toLowerCase() !== owner.toLowerCase() || !team || rest.length)) no(`${who} is no team of ${owner}, and only its teams can be asked here.`);
    const now = await write(host, "POST", `${path}/pulls/${pr.number}/requested_reviewers`, team ? { team_reviewers: [team] } : { reviewers: [who] });
    const names = [...now.requested_reviewers.map(({ login }) => login), ...now.requested_teams.map(({ slug }) => `${owner}/${slug}`)];
    if (!names.some((name) => name.toLowerCase() === who.toLowerCase())) throw new Error(`GitHub took the request, but does not say that it waits for ${who}.`);
    return { says: `GitHub waits for a review of: ${names.join(", ")}` };
  },

  async merge({ host, pr, path, version, method, base }) {
    if (pr.baseRefName !== base) no(`Its target branch is ${pr.baseRefName} now, and not ${base}.`);
    if (pr.state === "MERGED") return { says: `It was merged into ${base} already.`, version };
    if (pr.state === "CLOSED") no("It was closed.");
    if (pr.isDraft) no(WHY_NOT.DRAFT);
    if (pr.isInMergeQueue) return { says: `It waits in line for ${base} already.`, version };
    // GitHub would let an administrator merge past the rules without a word.
    if (WHY_NOT[pr.mergeStateStatus]) no(WHY_NOT[pr.mergeStateStatus]);
    if (pr.isMergeQueueEnabled) {
      const { enqueuePullRequest } = await mutate(
        host,
        "mutation($id: ID!, $head: GitObjectID!) { enqueuePullRequest(input: { pullRequestId: $id, expectedHeadOid: $head }) { mergeQueueEntry { position } } }",
        { id: pr.id, head: version },
      );
      return { says: `It is not merged yet. It waits in line for ${base}, at place ${enqueuePullRequest.mergeQueueEntry.position}.`, version };
    }
    if (!methods(pr.repository).includes(method)) no(`The repository does not allow this way to merge, only: ${methods(pr.repository).join(", ")}.`);
    const { sha } = await write(host, "PUT", `${path}/pulls/${pr.number}/merge`, { sha: version, merge_method: method });
    return { says: `It is merged into ${base}, as commit ${sha.slice(0, 10)}.`, version };
  },

  async close({ host, pr, path, version }) {
    if (pr.state === "MERGED") no("It was merged, so it cannot be closed any more.");
    if (pr.state === "CLOSED") return { says: "It was closed already.", version };
    await write(host, "PATCH", `${path}/pulls/${pr.number}`, { state: "closed" });
    return { says: "It is closed, and nothing was merged.", version };
  },

  async make_ready({ host, pr, version }) {
    if (pr.state !== "OPEN") no("It is not open any more.");
    if (!pr.isDraft) return { says: "It was ready for review already.", version };
    await mutate(host, "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }", { id: pr.id });
    return { says: "It is ready for review.", version };
  },
};

export async function act(host, id, { artifact: { version }, action, input, operation }) {
  try {
    const pr = await ask(host, id, NOW);
    if (pr.headRefOid !== version) no("Somebody changed it since you looked.");
    const path = `/repos/${pr.repository.nameWithOwner}`;
    return { did: await actions[action]({ ...input, host, pr, path, version, operation }) };
  } catch (error) {
    return written && !(error instanceof Refused) ? { unsure: error.message } : { refused: error.message };
  }
}

const COMMENTS = "nodes { fullDatabaseId viewerDidAuthor body }";
const TRACES = `${NOW}
  timelineItems(itemTypes: ADDED_TO_MERGE_QUEUE_EVENT, last: 1) { nodes { __typename } }
  reviewRequests(first: 100) { nodes { requestedReviewer { ... on Actor { login } ... on Team { combinedSlug } } } }
  comments(last: 100) { ${COMMENTS} }
  reviewThreads(last: 100) { nodes { comments(last: 30) { ${COMMENTS} } } }`;

/** What shows that an action happened, or nothing. */
const traces = {
  comment(pr, { operation }) {
    const mine = pr.comments.nodes.find(({ viewerDidAuthor, body }) => viewerDidAuthor && body.startsWith(mark(operation)));
    return mine && { says: "The comment is there.", entry: `comment-${mine.fullDatabaseId}` };
  },
  answer(pr, { operation }) {
    const mine = pr.reviewThreads.nodes.flatMap(({ comments }) => comments.nodes).find(({ viewerDidAuthor, body }) => viewerDidAuthor && body.startsWith(mark(operation)));
    return mine && { says: "The answer is there.", entry: `line-${mine.fullDatabaseId}` };
  },
  ask_review(pr, { input: { who } }) {
    const names = pr.reviewRequests.nodes.map(({ requestedReviewer: one }) => (one?.login ?? one?.combinedSlug)?.toLowerCase());
    return names.includes(who.toLowerCase()) && { says: `GitHub waits for a review of ${who}.` };
  },
  merge(pr, { input: { base } }) {
    if (pr.baseRefName !== base) return;
    if (pr.state === "MERGED") return { says: `It is merged into ${base}.`, version: pr.headRefOid };
    return pr.isInMergeQueue && { says: `It waits in line for ${base}.`, version: pr.headRefOid };
  },
  close: (pr) => pr.state === "CLOSED" && { says: "It is closed.", version: pr.headRefOid },
  make_ready: (pr) => pr.state === "OPEN" && !pr.isDraft && { says: "It is ready for review.", version: pr.headRefOid },
};

export async function didIt(host, id, asked) {
  try {
    const pr = await ask(host, id, TRACES);
    const other = pr.headRefOid !== asked.artifact.version;
    const words = asked.action === "comment" || asked.action === "answer" || asked.action === "ask_review";
    const trace = (words || !other) && traces[asked.action](pr, asked);
    if (trace) return { did: trace };
    // GitHub compares the commit by itself, so a merge that is still on its way fails too. But a merge queue may have taken it before.
    const queued = pr.isMergeQueueEnabled || pr.timelineItems.nodes.length > 0;
    if (asked.action === "merge" && other && pr.state !== "MERGED" && !queued) return { did_not: "Somebody changed it before it was merged, so GitHub does not merge what you saw any more." };
    return { unsure: "GitHub shows no sign of it. It can still have happened, so look there before you try again." };
  } catch (error) {
    return { unsure: error.message };
  }
}

/** The work is accepted, so its merge is next, if nothing at all stands in its way and the accepted commit is its newest one. */
export async function propose(host, id, { moment: { commit }, artifact: { version } }) {
  const pr = await ask(host, id, NOW);
  const { baseRefName: base, repository } = pr;
  const ready = pr.state === "OPEN" && !pr.isDraft && !pr.isInMergeQueue && ["CLEAN", "HAS_HOOKS"].includes(pr.mergeStateStatus);
  if (!ready || pr.headRefOid !== version || commit !== version) return [];
  const usual = repository.viewerDefaultMergeMethod.toLowerCase();
  const method = methods(repository).includes(usual) ? usual : methods(repository)[0];
  return [{ action: "merge", input: { method, base }, why: `The result is accepted, and GitHub says that nothing stands in the way of a merge into ${base}.` }];
}
