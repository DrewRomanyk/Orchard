// Read the signed-in account, repository and recipient independently of GitHub's search index.
import { createHash } from "node:crypto";
import { graphql, Refused, send } from "./github.mjs";

const PERSON = "... on User { databaseId login }";
const SUBJECT = `__typename ${PERSON} ... on Team { databaseId combinedSlug }`;
const LOOK = `query($ids:[ID!]!) {
  viewer { databaseId }
  nodes(ids:$ids) { ... on PullRequest {
    id number title url state repository { id }
    reviewRequests(first:100) { totalCount nodes { requestedReviewer { ${SUBJECT} } } }
    timelineItems(last:100,itemTypes:[REVIEW_REQUESTED_EVENT,REVIEW_REQUEST_REMOVED_EVENT]) {
      nodes {
        ... on ReviewRequestedEvent { id createdAt actor { ${PERSON} } requestedReviewer { ${SUBJECT} } }
        ... on ReviewRequestRemovedEvent { requestedReviewer { ${SUBJECT} } }
      }
    }
  } }
}`;

const problem = (code) => { throw Object.assign(new Error(), { problem: code }); };
const stable = (id) => Number.isSafeInteger(id) && id > 0;
const same = (left, right) => typeof left === "string" && left.toLowerCase() === right.toLowerCase();

async function resolve({ account, scope, selector, mode }, query) {
  const [, host, owner, name] = scope.match(/^([a-z0-9][a-z0-9.-]*)\/([a-z0-9-]+)\/([a-z0-9._-]+)$/i) ?? [];
  if (!host || host !== host.toLowerCase() || mode !== "now") problem("changed");
  // An extra repository or an OR can widen a saved search, even when it looks like a qualifier.
  const [, repo, who, org, slug] = selector.match(/^repo:([\w.-]+\/[\w.-]+) is:pr is:open (user-review-requested:@me|team-review-requested:([\w-]+)\/([\w-]+))(?: (?:author|label|base|draft):[\w./-]+)*$/) ?? [];
  if (!same(repo, `${owner}/${name}`) || (org && !same(org, owner))) problem("changed");
  const team = org ? "organization(login:$owner){ team(slug:$slug){ databaseId combinedSlug viewerIsAMember } }" : "";
  const key = await query(host, `query($owner:String!,$name:String!${org ? ",$slug:String!" : ""}) {
    viewer { databaseId login } repository(owner:$owner,name:$name) { id nameWithOwner } ${team}
  }`, { owner, name, ...(org && { slug }) });
  const { viewer, repository, organization, hidden } = key;
  if (hidden.size || !stable(viewer.databaseId) || !same(viewer.login, account)) problem("denied");
  if (!repository.id || !same(repository.nameWithOwner, repo)) problem("changed");
  const target = org ? organization?.team : viewer;
  if (org && (!target?.viewerIsAMember || !same(target.combinedSlug, `${org}/${slug}`))) problem("denied");
  if (!who || !stable(target.databaseId)) problem("denied");
  const subject = { type: org ? "team" : "person", id: `${host}/${target.databaseId}` };
  const digest = createHash("sha256").update(JSON.stringify([scope, repository.id, selector])).digest("hex");
  const selection = JSON.stringify([viewer.databaseId, subject.type, target.databaseId, digest]);
  return { host, viewer, repository, subject, selection };
}

function checked(pin, hit, pr) {
  const { host, repository, subject } = pin;
  if (pr?.id !== hit.node_id || pr.number !== hit.number || pr.repository?.id !== repository.id) problem("changed");
  if (!["OPEN", "CLOSED", "MERGED"].includes(pr.state)) problem("partial");
  if (pr.state !== "OPEN") return;
  if (!same(pr.url, `https://${host}/${repository.nameWithOwner}/pull/${pr.number}`)) problem("changed");
  const matches = ({ requestedReviewer: r }) => {
    if (!stable(r?.databaseId) || !["User", "Team"].includes(r.__typename)) problem("partial");
    return (r.__typename === "Team" ? "team" : "person") === subject.type && `${host}/${r.databaseId}` === subject.id;
  };
  const pending = pr.reviewRequests;
  if (pending.nodes.length !== pending.totalCount) problem("partial");
  if (!pending.nodes.some(matches)) return;
  const event = pr.timelineItems.nodes.findLast(({ requestedReviewer: r }) => r?.databaseId && matches({ requestedReviewer: r }));
  const entry = event?.id && {
    id: event.id, type: "request", for: subject, text: "Review requested", at: event.createdAt,
    ...(stable(event.actor?.databaseId) && { by: { id: `${host}/${event.actor.databaseId}`, name: event.actor.login } }),
  };
  return { id: `${host}/${pr.id}`, title: [...pr.title].slice(0, 300).join(""), link: pr.url, ...(entry && { entry }) };
}

export async function discover(asked, query = graphql, request = send) {
  try {
    const pin = await resolve(asked, query);
    const { host, selection } = pin;
    const ids = new Set();
    const hits = [];
    let total;
    let pages = 0;
    do {
      if (++pages > 10) problem("too_many");
      const params = new URLSearchParams({ q: asked.selector, per_page: "100", page: String(pages) });
      const page = await request(host, "GET", `/search/issues?${params}`);
      if (page.incomplete_results !== false || !Number.isSafeInteger(page.total_count) || page.total_count < 0) problem("partial");
      total ??= page.total_count;
      if (total > 1000) problem("too_many");
      if (page.total_count !== total || page.items.length > 100) problem("partial");
      for (const hit of page.items) {
        if (!hit.pull_request || !hit.node_id || ids.has(hit.node_id) || !stable(hit.number)) problem("partial");
        ids.add(hit.node_id);
        hits.push(hit);
      }
      if (hits.length > total) problem("partial");
    } while (hits.length < total);
    const matches = [];
    for (let i = 0; i < total; i += 25) {
      const batch = hits.slice(i, i + 25);
      const result = await query(host, LOOK, { ids: batch.map((row) => row.node_id) });
      if (result.viewer.databaseId !== pin.viewer.databaseId) problem("changed");
      if (result.hidden.size || result.nodes.length !== batch.length) problem("partial");
      batch.forEach((hit, index) => {
        const match = checked(pin, hit, result.nodes[index]);
        if (match) matches.push(match);
      });
    }
    if ((await resolve(asked, query)).selection !== selection) problem("changed");
    return { account: asked.account, scope: asked.scope, selection, pages, matches };
  } catch (error) {
    if (error.notBefore) return { problem: "limited", notBefore: error.notBefore };
    return { problem: error.problem ?? (error instanceof Refused ? "denied" : "unknown") };
  }
}
