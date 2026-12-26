// The repository of "Acme" in the demo, where nobody merges but a bot. A comment `/merge` starts its job, and what became
// of that stands only in a check of that name. How it goes is written down here, so that both cases can be shown.
import { readFileSync, renameSync, writeFileSync } from "node:fs";

const file = new URL("../../bot.json", import.meta.url);
const PLACE = "acme/site";
const JOB = "acme/merge";
const PULLS = {
  41: { title: "Show the timer on the first page", head: "5a0c3e81b7d24f96a1c8e0b35d7f42961e8c0a41", jobs: ["TIMED_OUT", "SUCCESS"] },
  42: { title: "Let visitors choose a sound", head: "9e41d7a2c05b8f3d6e17a4c9b28f50d3718ac642", jobs: ["FAILURE"] },
};

const link = (number) => `https://github.com/${PLACE}/pull/${number}`;
const idOf = (number) => `PR_acme_${number}`;

function read() {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return Object.fromEntries(Object.keys(PULLS).map((number) => [number, { comments: [], jobs: [] }]));
  }
}
function write(all) {
  const next = new URL("../../bot.json.next", import.meta.url);
  writeFileSync(next, JSON.stringify(all));
  renameSync(next, file);
}

/** A job runs in the first look after it began, and in the one after that it has ended. So nobody has to wait for a clock. */
function goOn({ jobs }) {
  const job = jobs.at(-1);
  if (!job || job.conclusion) return;
  if (job.seen) job.conclusion = PULLS[job.pull].jobs[Math.min(jobs.length, PULLS[job.pull].jobs.length) - 1];
  job.seen = true;
}

const list = (nodes) => ({ totalCount: nodes.length, pageInfo: { hasNextPage: false, hasPreviousPage: false, endCursor: null }, nodes });
const byGitHub = { databaseId: 15368, name: "GitHub Actions" };

/** `like` is another pull request, for everything that is the same here. */
function shown(number, { comments, jobs }, like) {
  const { title, head } = PULLS[number];
  const url = link(number);
  const merged = jobs.at(-1)?.conclusion === "SUCCESS";
  const failed = jobs.length > 0 && !merged;
  const check = ({ name, conclusion, at, id }) => ({
    name, status: conclusion ? "COMPLETED" : "IN_PROGRESS", conclusion, isRequired: false, detailsUrl: `${url}/checks?check_run_id=${id}`, url: `${url}/checks`, startedAt: at, completedAt: conclusion && at,
    checkSuite: { app: byGitHub, workflowRun: { runNumber: id, event: "pull_request", workflow: { databaseId: id, name } } },
  });
  const began = like.createdAt;
  return {
    ...like, id: idOf(number), number, title, url, body: "At Acme only the bot merges, once somebody writes `/merge`.", headRefOid: head, headRefName: `site/${number}`, isDraft: false,
    state: merged ? "MERGED" : "OPEN", mergeStateStatus: merged ? "UNKNOWN" : failed ? "UNSTABLE" : "CLEAN", reviewDecision: null,
    headRepositoryOwner: { login: "acme" }, repository: { ...like.repository, nameWithOwner: PLACE },
    baseRef: { ...like.baseRef, branchProtectionRule: null }, labels: { nodes: [] },
    reviewRequests: list([]), asked: list([]), reviews: list([]), opinions: list([]), threads: list([]),
    comments: list(comments.map((one) => ({ ...one, isMinimized: false, url: `${url}#issuecomment-${one.fullDatabaseId}`, author: { __typename: "User", login: "you", databaseId: 4100 }, viewerDidAuthor: true }))),
    statusCheckRollup: { commit: { checkSuites: list([]) }, contexts: list([
      check({ name: "Tests", conclusion: "SUCCESS", at: began, id: 1 }),
      ...jobs.slice(-1).map((job) => check({ name: JOB, ...job })),
    ]) },
  };
}

export const knows = ({ id, owner, name }) => (id ? id.startsWith("PR_acme_") : `${owner}/${name}` === PLACE);

export function graphql(query, { id, number = Number(id?.split("_").at(-1)) }, like) {
  if (!PULLS[number]) return { repository: { pullRequest: null } };
  const all = read();
  if (query.includes("statusCheckRollup")) {
    goOn(all[number]);
    write(all);
  }
  const node = shown(number, all[number], like);
  return { viewer: { login: "you" }, repository: { pullRequest: node }, node: { ...node, reviewThreads: node.threads } };
}

/** What a program asks for at this repository, or nothing if it is about another one. */
export function send(method, path, body) {
  const [, rest] = path.match(new RegExp(`^/repos/${PLACE}/(.+)$`)) ?? [];
  if (!rest) return undefined;
  const all = read();
  const [, head, what] = rest.match(/^commits\/(\w+)\/([a-z-]+)\?/) ?? [];
  if (what) {
    const { jobs } = Object.entries(PULLS).filter(([, pull]) => pull.head === head).map(([number]) => all[number])[0];
    const runs = jobs.map(({ id, at, conclusion, pull }) => ({
      id, name: JOB, status: conclusion ? "completed" : "in_progress", conclusion: conclusion?.toLowerCase() ?? null, started_at: at, details_url: `${link(pull)}/checks?check_run_id=${id}`,
    }));
    return what === "statuses" ? [] : { check_runs: rest.includes(encodeURIComponent(JOB)) ? runs : [] };
  }
  const [, number] = rest.match(/^issues\/(\d+)\/comments$/) ?? [];
  if (method !== "POST" || !PULLS[number]) throw new Error("In this demo one can only comment there.");
  const { comments, jobs } = all[number];
  const [id, at] = [Number(`${number}${100 + comments.length}`), new Date().toISOString()];
  comments.push({ fullDatabaseId: String(id), body: body.body, createdAt: at });
  if (/^\/merge\b/m.test(body.body)) jobs.push({ id, at, pull: number, conclusion: null });
  write(all);
  return { id };
}
