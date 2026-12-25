// Changes something at GitHub. Each action looks first, and has GitHub compare what GitHub can compare.
import { graphql, Refused, send } from "./github.mjs";

const NOW = `id number state isDraft headRefOid baseRefName isInMergeQueue isMergeQueueEnabled mergeStateStatus
  repository { nameWithOwner mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed }`;

const WHY_NOT = {
  BEHIND: "Its branch has to take in the base branch first.",
  BLOCKED: "A rule of the repository does not allow it yet, such as a check or a review.",
  DIRTY: "It has conflicts.",
  DRAFT: "It is a draft.",
  UNKNOWN: "GitHub is still working out whether it can be merged. Try it again in a minute.",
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
    const number = comment.match(/^line-(\d+)$/)?.[1] ?? no("Only a comment on a line has a conversation. Its ID begins with line-.");
    const first = await send(host, "GET", `${path}/pulls/comments/${number}`);
    if (!first.pull_request_url.endsWith(`/pulls/${pr.number}`)) no("This comment belongs to another pull request.");
    // GitHub takes no answer to an answer, only one to the first comment.
    const { id } = await write(host, "POST", `${path}/pulls/${pr.number}/comments/${first.in_reply_to_id ?? first.id}/replies`, { body: mark(operation) + text });
    return { says: "The answer is there.", entry: `line-${id}` };
  },

  async ask_review({ host, pr, path, who }) {
    if (pr.state !== "OPEN") no("It is not open.");
    const team = who.split("/")[1];
    const now = await write(host, "POST", `${path}/pulls/${pr.number}/requested_reviewers`, team ? { team_reviewers: [team] } : { reviewers: [who] });
    const names = [...now.requested_reviewers.map(({ login }) => login), ...now.requested_teams.map(({ name }) => name)];
    return { says: `A review is wanted now from: ${names.join(", ")}`.slice(0, 500) };
  },

  async merge({ host, pr, path, version, method, base }) {
    if (pr.state !== "OPEN") no(pr.state === "MERGED" ? "It is merged already." : "It is closed.");
    if (pr.isDraft) no(WHY_NOT.DRAFT);
    if (pr.baseRefName !== base) no(`It goes into ${pr.baseRefName} now, and not into ${base}.`);
    if (pr.isInMergeQueue) no("It is in the merge queue already.");
    // GitHub would let an administrator merge past the rules without a word.
    if (WHY_NOT[pr.mergeStateStatus]) no(WHY_NOT[pr.mergeStateStatus]);
    if (pr.isMergeQueueEnabled) {
      const { enqueuePullRequest } = await mutate(
        host,
        "mutation($id: ID!, $head: GitObjectID!) { enqueuePullRequest(input: { pullRequestId: $id, expectedHeadOid: $head }) { mergeQueueEntry { position } } }",
        { id: pr.id, head: version },
      );
      return { says: `It is not merged yet. It is number ${enqueuePullRequest.mergeQueueEntry.position} in the merge queue of ${base}, which has a method of its own.`, version };
    }
    if (!methods(pr.repository).includes(method)) no(`The repository allows only: ${methods(pr.repository).join(", ")}.`);
    const { sha } = await write(host, "PUT", `${path}/pulls/${pr.number}/merge`, { sha: version, merge_method: method });
    return { says: `It is merged into ${base} as ${sha.slice(0, 10)}.`, version };
  },

  async close({ host, pr, path, version }) {
    if (pr.state !== "OPEN") no("It is not open.");
    await write(host, "PATCH", `${path}/pulls/${pr.number}`, { state: "closed" });
    return { says: "It is closed, without a merge.", version };
  },

  async make_ready({ host, pr, version }) {
    if (pr.state !== "OPEN" || !pr.isDraft) no("It is no open draft.");
    await mutate(host, "mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }", { id: pr.id });
    return { says: "It is ready for review.", version };
  },
};

export async function act(host, id, { artifact: { version }, action, input, operation }) {
  try {
    const { node: pr } = await graphql(host, `query($id: ID!) { node(id: $id) { ... on PullRequest { ${NOW} } } }`, { id });
    if (pr.headRefOid !== version) no("It has other commits now.");
    const path = `/repos/${pr.repository.nameWithOwner}`;
    return { did: await actions[action]({ ...input, host, pr, path, version, operation }) };
  } catch (error) {
    const words = error.message.slice(0, 500);
    return written && !(error instanceof Refused) ? { unsure: words } : { refused: words };
  }
}

const PROOF = `${NOW}
  reviewRequests(first: 100) { nodes { requestedReviewer { ... on Actor { login } ... on Team { combinedSlug } } } }
  comments(last: 100) { nodes { fullDatabaseId viewerDidAuthor body } }
  reviewThreads(last: 100) { nodes { comments(last: 30) { nodes { fullDatabaseId viewerDidAuthor body } } } }`;

export async function didIt(host, id, { artifact: { version }, action, input, operation }) {
  try {
    const { node: pr } = await graphql(host, `query($id: ID!) { node(id: $id) { ... on PullRequest { ${PROOF} } } }`, { id });
    const same = pr.headRefOid === version;
    const mine = ({ viewerDidAuthor, body }) => viewerDidAuthor && body.startsWith(mark(operation));

    if (action === "comment") {
      const found = pr.comments.nodes.find(mine);
      if (found) return { did: { says: "The comment is there.", entry: `comment-${found.fullDatabaseId}` } };
    }
    if (action === "answer") {
      const found = pr.reviewThreads.nodes.flatMap(({ comments }) => comments.nodes).find(mine);
      if (found) return { did: { says: "The answer is there.", entry: `line-${found.fullDatabaseId}` } };
    }
    if (action === "ask_review") {
      const names = pr.reviewRequests.nodes.map(({ requestedReviewer: one }) => (one?.login ?? one?.combinedSlug)?.toLowerCase());
      if (names.includes(input.who.toLowerCase())) return { did: { says: `A review of ${input.who} is wanted.` } };
    }
    if (action === "merge") {
      if (same && pr.state === "MERGED" && pr.baseRefName === input.base) return { did: { says: `It is merged into ${input.base}.`, version } };
      if (same && pr.isInMergeQueue) return { did: { says: "It is in the merge queue.", version } };
      // GitHub compares the head by itself, so a merge that is still on its way fails too.
      if (!same && pr.state === "OPEN") return { did_not: "It is open and has other commits now, so GitHub refuses this merge." };
    }
    if (action === "close" && same && pr.state === "CLOSED") return { did: { says: "It is closed.", version } };
    if (action === "make_ready" && same && !pr.isDraft) return { did: { says: "It is ready for review.", version } };
    return { unsure: "GitHub shows no trace of it. That is no proof." };
  } catch (error) {
    return { unsure: error.message.slice(0, 500) };
  }
}
