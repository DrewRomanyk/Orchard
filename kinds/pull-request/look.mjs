// Reads one pull request, with everything that is so now.
import { methods, unmark } from "./act.mjs";
import { graphql } from "./github.mjs";

const WHO = "login ... on User { databaseId } ... on Bot { databaseId } ... on Mannequin { databaseId }";
const PAGE = "pageInfo { hasNextPage endCursor }";

/** Lists that have to be complete, because a field says something about all of them. */
const LISTS = {
  checks: (after) => `statusCheckRollup { contexts(first: 100${after}) { ${PAGE} nodes {
    ... on CheckRun { name status conclusion isRequired(pullRequestId: $id) detailsUrl url startedAt completedAt
      checkSuite { workflowRun { runNumber event workflow { databaseId name } } } }
    ... on StatusContext { context state isRequired(pullRequestId: $id) targetUrl description createdAt } } } }`,
  threads: (after) => `threads: reviewThreads(first: 100${after}) { ${PAGE} nodes {
    id isResolved isOutdated path line originalLine originalStartLine diffSide
    comments(last: 50) { pageInfo { hasPreviousPage } nodes {
      fullDatabaseId state isMinimized body url createdAt publishedAt originalCommit { oid } replyTo { fullDatabaseId } author { ${WHO} } } } } }`,
  opinions: (after) => `opinions: latestOpinionatedReviews(first: 100${after}) { ${PAGE} nodes { state authorCanPushToRepository commit { oid } } }`,
  files: (after) => `files(first: 100${after}) { ${PAGE} nodes { path changeType additions deletions } }`,
};
const MOST_FILES = 300;

const ALL = `query($id: ID!) {
  viewer { login }
  node(id: $id) { ... on PullRequest {
    number title url body state isDraft createdAt headRefOid headRefName baseRefName isCrossRepository
    additions deletions changedFiles mergeable mergeStateStatus reviewDecision isInMergeQueue
    author { ${WHO} }
    headRepositoryOwner { login }
    repository { nameWithOwner defaultBranchRef { name } mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed }
    baseRef {
      refUpdateRule { requiredStatusCheckContexts }
      rules(first: 100) { nodes { parameters { ... on RequiredStatusChecksParameters { requiredStatusChecks { context } } } } }
    }
    autoMergeRequest { enabledAt }
    mergeQueueEntry { position state }
    labels(first: 100) { nodes { name } }
    reviewRequests(first: 100) { totalCount nodes { asCodeOwner requestedReviewer { ... on Actor { login } ... on Team { combinedSlug } } } }
    comments(last: 100) { pageInfo { hasPreviousPage } nodes { fullDatabaseId isMinimized body url createdAt author { ${WHO} } } }
    reviews(last: 100) { pageInfo { hasPreviousPage } nodes {
      fullDatabaseId state body url createdAt submittedAt authorCanPushToRepository commit { oid } author { ${WHO} } } }
    ${Object.values(LISTS).map((list) => list("")).join("\n")}
  } }
}`;

const listIn = (pr, name) => (name === "checks" ? pr.statusCheckRollup?.contexts : pr[name]);

async function whole(host, id, pr, name, most = Infinity) {
  let page = listIn(pr, name);
  const nodes = [...(page?.nodes ?? [])];
  while (page?.pageInfo.hasNextPage && nodes.length < most) {
    const { node } = await graphql(host, `query($id: ID!, $after: String!) { node(id: $id) { ... on PullRequest { headRefOid ${LISTS[name](", after: $after")} } } }`, {
      id,
      after: page.pageInfo.endCursor,
    });
    page = listIn(node, name);
    if (node.headRefOid !== pr.headRefOid || !page) throw new Error("It got other commits while this program read it.");
    nodes.push(...page.nodes);
  }
  return nodes.filter(Boolean);
}

const OUTCOMES = { SUCCESS: "passed", NEUTRAL: "skipped", SKIPPED: "skipped", PENDING: "running", EXPECTED: "running" };

/** Check runs and commit statuses, without runs that a newer one of the same workflow replaced, and with required ones that are missing. */
function checksOf(contexts, required) {
  const run = (check) => check.checkSuite?.workflowRun;
  const replaced = (check) => contexts.some((other) => run(check) && run(other) && other.name === check.name
    && run(other).event === run(check).event && run(other).workflow.databaseId === run(check).workflow.databaseId && run(other).runNumber > run(check).runNumber);
  const checks = contexts.filter((check) => !replaced(check)).map((check) => {
    const done = check.context ? check.state : check.status === "COMPLETED" ? check.conclusion : "PENDING";
    return {
      name: check.context ?? check.name,
      workflow: run(check)?.workflow.name ?? null,
      state: OUTCOMES[done] ?? "failed",
      required: check.isRequired,
      says: check.description ?? done.toLowerCase(),
      link: (check.context ? check.targetUrl : check.detailsUrl ?? check.url) ?? null,
      started: check.startedAt ?? check.createdAt ?? null,
      finished: check.completedAt ?? null,
    };
  });
  const missing = [...required].filter((name) => !checks.some((check) => check.name === name));
  return [...checks, ...missing.map((name) => ({ name, workflow: null, state: "missing", required: true, says: "It did not report yet.", link: null, started: null, finished: null }))];
}

function outcome(checks) {
  if (checks.some(({ state }) => state === "failed")) return "failed";
  if (checks.some(({ state }) => state === "running" || state === "missing")) return "waiting";
  return checks.length ? "passed" : "none";
}

const REVIEWS = { APPROVED: "Approved", CHANGES_REQUESTED: "Changes requested", COMMENTED: "Reviewed", DISMISSED: "This review was dismissed" };

/** A name of a file can hold what Orchard refuses in a place, and then the whole reading would be refused. */
function place(path, line) {
  const name = path.replace(/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, "?").trim();
  return `${name.length > 250 ? `…${name.slice(-249)}` : name || "?"}${line}`;
}

/** Everything that people wrote, oldest first. `where` is the line of the first comment, and not where that line is now. */
function entriesOf(host, pr, threads, room) {
  // Another GitHub has accounts with the same numbers.
  const by = (actor) => ({ by: { name: actor?.login ?? "ghost", ...(actor?.databaseId && { id: `${host}/${actor.databaseId}` }) } });
  const about = (commit) => commit && { about: commit.oid };
  const cut = (text) => (text.length > 16_000 ? `${text.slice(0, 15_999)}…` : text);
  const lists = [pr.comments, pr.reviews, ...threads.map(({ comments }) => comments)];
  const time = (node) => node.submittedAt ?? node.publishedAt ?? node.createdAt;

  const entries = [
    ...(pr.body ? [{ id: "description", type: "description", ...by(pr.author), text: cut(pr.body), at: pr.createdAt, link: pr.url }] : []),
    ...pr.comments.nodes.filter(({ isMinimized }) => !isMinimized).map((comment) => (
      { id: `comment-${comment.fullDatabaseId}`, type: "comment", ...by(comment.author), text: cut(unmark(comment.body)), at: time(comment), link: comment.url })),
    // Only its author sees a review that is not sent yet, and one with nothing but comments on lines says nothing by itself.
    ...pr.reviews.nodes.filter(({ state, body }) => state !== "PENDING" && (state !== "COMMENTED" || body)).map((review) => (
      { id: `review-${review.fullDatabaseId}`, type: "review", ...by(review.author), text: cut([REVIEWS[review.state], review.body].filter(Boolean).join("\n")), at: time(review), link: review.url, ...about(review.commit) })),
    ...threads.flatMap((thread) => {
      const lines = [thread.originalStartLine, thread.originalLine].filter(Boolean).join("-");
      const where = place(thread.path, `${lines && `:${lines}`}${thread.diffSide === "LEFT" ? " (before the change)" : ""}`);
      return thread.comments.nodes.filter(({ state, isMinimized }) => state !== "PENDING" && !isMinimized).map((comment) => (
        // An answer today in an old conversation is about today.
        { id: `line-${comment.fullDatabaseId}`, type: "line_comment", ...by(comment.author), text: cut(unmark(comment.body)), at: time(comment), link: comment.url, where,
          ...(comment.replyTo ? { replyTo: `line-${comment.replyTo.fullDatabaseId}` } : about(comment.originalCommit)) }));
    }),
  ].sort((one, other) => (one.at < other.at ? -1 : 1));

  // Older than the start of a list that goes on, something is missing between the others.
  const from = lists.filter(({ pageInfo }) => pageInfo.hasPreviousPage).map(({ nodes }) => time(nodes[0])).sort().at(-1) ?? "";
  const newest = entries.filter(({ at }) => at >= from).slice(-200).reverse().filter((entry) => (room -= size(entry)) > 0).reverse();
  return { entries: newest, ...((from || newest.length < entries.length) && { more: true }) };
}

const size = (value) => Buffer.byteLength(JSON.stringify(value));

const quoted = (name) => JSON.stringify(name);
const NEAR = "nodes { number title url isDraft headRefName baseRefName isCrossRepository }";

/** How far it is behind, and the open pull requests that it builds on or that build on it, the lowest first. */
async function around(host, id, pr) {
  // Everything goes into the default branch, so it links no two pull requests.
  const root = pr.repository.defaultBranchRef?.name;
  const inside = (name) => (name === root ? undefined : name);
  const link = (one) => ({ number: one.number, title: one.title, link: one.url, head: one.headRefName, base: one.baseRefName, draft: one.isDraft, here: one.number === pr.number });
  const chain = [link(pr)];
  if (pr.state !== "OPEN") return { chain, behind: null, stacked: null };

  const branch = pr.isCrossRepository ? `${pr.headRepositoryOwner?.login}:${pr.headRefName}` : pr.headRefName;
  let behind;
  let below = inside(pr.baseRefName);
  const up = pr.isCrossRepository ? [] : [inside(pr.headRefName)];
  do {
    const above = up.shift();
    const { node } = await graphql(host, `query($id: ID!) { node(id: $id) { ... on PullRequest {
      ${behind === undefined ? `baseRef { compare(headRef: ${quoted(branch)}) { behindBy } }` : ""}
      ${below ? `repository { below: pullRequests(headRefName: ${quoted(below)}, states: OPEN, first: 20) { ${NEAR} } }` : ""}
      ${above ? `repository { above: pullRequests(baseRefName: ${quoted(above)}, states: OPEN, first: 20) { ${NEAR} } }` : ""}
      number
    } } }`, { id });
    behind ??= node.baseRef?.compare?.behindBy ?? null;
    const fresh = (list) => (list?.nodes ?? []).filter(({ number }) => !chain.some((one) => one.number === number));
    // A branch of a fork can have the same name.
    const next = fresh(node.repository?.below).find(({ isCrossRepository }) => !isCrossRepository);
    below = inside(next?.baseRefName);
    if (next) chain.unshift(link(next));
    for (const one of fresh(node.repository?.above)) {
      chain.push(link(one));
      if (!one.isCrossRepository && inside(one.headRefName)) up.push(one.headRefName);
    }
  } while ((below || up.length) && chain.length < 20);
  return { chain, behind, stacked: !chain[0].here };
}

/** The longest list gets shorter until all of it fits. */
function fit(data, room) {
  while (size(data) > room) {
    const [longest] = Object.keys(data).filter((name) => Array.isArray(data[name])).sort((one, other) => size(data[other]) - size(data[one]));
    data[longest] = data[longest].slice(0, Math.floor(data[longest].length * 0.8));
    data.cut = true;
  }
  return data;
}

const DECISIONS = { APPROVED: "approved", CHANGES_REQUESTED: "changes_requested", REVIEW_REQUIRED: "needed" };
const MERGE = { CLEAN: "ready", HAS_HOOKS: "ready", UNSTABLE: "ready_without_all_checks", BLOCKED: "not_allowed_yet", BEHIND: "needs_update", DIRTY: "conflicts", DRAFT: "draft" };

/** `room` is how many bytes Orchard takes for this one. */
export async function look(host, id, room) {
  const { viewer, node: pr, hidden } = await graphql(host, ALL, { id });
  /** What GitHub did not say is unknown, and never none. */
  const known = (name, value) => (hidden.has(name) ? null : value);

  // Nobody else sees the drafts of this account.
  const threads = (await whole(host, id, pr, "threads")).filter(({ comments }) => comments.nodes.some(({ state }) => state !== "PENDING"));
  // Anybody with an account can approve. Only the word of people who may write counts.
  const opinions = (await whole(host, id, pr, "opinions")).filter(({ authorCanPushToRepository }) => authorCanPushToRepository);
  const files = await whole(host, id, pr, "files", MOST_FILES);
  const contexts = await whole(host, id, pr, "checks");
  const rules = pr.baseRef?.rules?.nodes ?? [];
  const checks = checksOf(contexts, new Set([
    ...(pr.baseRef?.refUpdateRule?.requiredStatusCheckContexts ?? []),
    ...rules.flatMap(({ parameters }) => parameters?.requiredStatusChecks ?? []).map(({ context }) => context),
  ]));
  const merge = MERGE[pr.mergeStateStatus] ?? null;
  const all = outcome(checks);
  // Without the rules nobody knows if a required check is missing, unless GitHub itself would merge.
  const missed = (hidden.has("rules") || hidden.has("refUpdateRule")) && merge !== "ready" && (all === "passed" || all === "none");
  const { chain, behind, stacked } = await around(host, id, pr);

  const approvals = opinions.filter(({ state }) => state === "APPROVED");
  const current = approvals.filter(({ commit }) => commit?.oid === pr.headRefOid).length;
  const name = (one) => one?.login ?? one?.combinedSlug ?? "somebody who is not shown";

  const data = fit({
    checks,
    files: files.map((file) => ({ path: file.path, change: file.changeType.toLowerCase(), added: file.additions, removed: file.deletions })),
    reviews: pr.reviews.nodes.filter(({ state }) => state !== "PENDING").map((review) => ({
      id: `review-${review.fullDatabaseId}`, by: review.author?.login ?? "ghost", state: review.state.toLowerCase(), may_approve: review.authorCanPushToRepository,
      current: review.commit?.oid === pr.headRefOid, at: review.submittedAt, link: review.url,
    })),
    awaited: (pr.reviewRequests?.nodes ?? []).map(({ asCodeOwner, requestedReviewer }) => ({ name: name(requestedReviewer), code_owner: asCodeOwner })),
    conversations: threads.map((thread) => ({
      file: thread.path, line: thread.line, resolved: thread.isResolved, outdated: thread.isOutdated,
      comments: thread.comments.nodes.filter(({ state }) => state !== "PENDING").map(({ fullDatabaseId }) => `line-${fullDatabaseId}`),
    })).sort((one, other) => one.resolved - other.resolved),
    chain,
    queue: pr.mergeQueueEntry && { position: pr.mergeQueueEntry.position, state: pr.mergeQueueEntry.state.toLowerCase() },
  }, Math.min(250_000, room / 2));

  return {
    title: pr.title,
    link: pr.url,
    version: pr.headRefOid,
    actsAs: viewer.login,
    fields: {
      state: pr.state.toLowerCase(),
      draft: pr.isDraft,
      checks: known("statusCheckRollup", missed ? null : all),
      merge: pr.state === "OPEN" ? merge : null,
      review: known("reviewDecision", DECISIONS[pr.reviewDecision] ?? "not_needed"),
      approvals: known("opinions", current),
      older_approvals: known("opinions", approvals.length - current),
      changes_requested: known("opinions", opinions.filter(({ state }) => state === "CHANGES_REQUESTED").length),
      reviews_awaited: known("reviewRequests", pr.reviewRequests?.totalCount ?? null),
      open_conversations: known("threads", threads.filter(({ isResolved }) => !isResolved).length),
      conflicts: { CONFLICTING: true, MERGEABLE: false }[pr.mergeable] ?? null,
      behind,
      stacked,
      in_queue: pr.isInMergeQueue,
      auto_merge: known("autoMergeRequest", Boolean(pr.autoMergeRequest)),
      from_fork: pr.isCrossRepository,
      files: pr.changedFiles,
      added: pr.additions,
      removed: pr.deletions,
      number: pr.number,
      repository: pr.repository.nameWithOwner,
      base: pr.baseRefName,
      head: pr.isCrossRepository ? `${pr.headRepositoryOwner?.login ?? "ghost"}:${pr.headRefName}` : pr.headRefName,
      author: pr.author?.login ?? "ghost",
      labels: known("labels", (pr.labels?.nodes ?? []).map((label) => label.name).join(", ").slice(0, 2000)),
      merge_methods: methods(pr.repository).join(", "),
    },
    // The fields need some room too.
    ...entriesOf(host, pr, threads, room - size(data) - 10_000),
    data,
  };
}
