// Which automatic checks count for a pull request, and what they come to.
import { send, textOf } from "./github.mjs";

const OUTCOMES = { SUCCESS: "passed", NEUTRAL: "skipped", SKIPPED: "skipped", PENDING: "running", EXPECTED: "running" };

/** Rules that want results of checks without saying here which ones. */
const UNNAMED = ["WORKFLOWS", "REQUIRED_WORKFLOW_STATUS_CHECKS", "CODE_SCANNING", "CODE_QUALITY", "CODE_COVERAGE", "SECRET_SCANNING", "LICENSE_COMPLIANCE_SCANNING", "UNKNOWN"];

/** The checks that have to pass, and from which app if a rule names one. `whole` only if there can be no other. */
export function requirementsOf(baseRef, hidden) {
  const { branchProtectionRule, refUpdateRule, rules } = baseRef ?? {};
  const older = branchProtectionRule?.requiredStatusChecks;
  // Who is no administrator gets only names from an older rule, and not whose checks they have to be.
  const names = refUpdateRule?.requiredStatusCheckContexts ?? [];
  const all = [
    ...(older ?? names.map((context) => ({ context }))).map(({ context, app }) => ({ name: context, app: app?.databaseId ?? null })),
    ...(rules?.nodes ?? []).flatMap(({ parameters }) => parameters?.requiredStatusChecks ?? []).map(({ context, integrationId }) => ({ name: context, app: integrationId ?? null })),
  ];
  return {
    required: [...new Map(all.map((one) => [JSON.stringify(one), one])).values()],
    whole: Boolean(rules) && !rules.pageInfo.hasNextPage && !rules.nodes.some(({ type }) => UNNAMED.includes(type))
      && Boolean(older || !names.length) && !(hidden.has("branchProtectionRule") && !refUpdateRule)
      && !["refUpdateRule", "rules", "requiredStatusChecks"].some((name) => hidden.has(name)),
  };
}

/** GitHub counts the jobs of a workflow only if one of these started it: https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks */
const EVENTS = ["push", "pull_request", "pull_request_review", "pull_request_target", "deployment", "deployment_status"];

const run = (check) => check.checkSuite?.workflowRun;
const called = (check) => check.context ?? check.name;
const sameWorkflow = (one, other) => one.workflow.databaseId === other.workflow.databaseId;
const newest = (one, all) => !all.some((other) => sameWorkflow(one, other) && other.runNumber > one.runNumber);

/** What counts on one commit. It is not `whole` if a run that counts shows no check, such as one that waits for somebody's yes. */
export function countedOn(rollup, contexts) {
  const suites = rollup?.commit.checkSuites;
  const counted = (suites?.nodes ?? []).filter(({ workflowRun }) => EVENTS.includes(workflowRun?.event));
  const runs = counted.map(({ workflowRun }) => workflowRun);
  const silent = counted.some(({ conclusion, workflowRun: one }) => newest(one, runs) && !["passed", "skipped"].includes(OUTCOMES[conclusion])
    && !contexts.some((check) => run(check) && sameWorkflow(run(check), one) && run(check).runNumber === one.runNumber));
  return {
    // A failure for another event stays, but only the newest run of all can meet a requirement.
    checks: contexts.filter((check) => !run(check) || (EVENTS.includes(run(check).event) && newest(run(check), runs.filter(({ event }) => event === run(check).event))))
      .map((check) => ({ ...check, current: !run(check) || newest(run(check), runs) })),
    whole: !silent && !suites?.pageInfo.hasNextPage,
  };
}

export const ORDER = ["failed", "missing", "running", "skipped", "passed"];
const web = (link) => (/^https?:\/\//i.test(link ?? "") ? link : null);

/** Check runs and commit statuses of the newest commit and of GitHub's test merge, with required ones that are missing. */
export function checksOf(head, test, required) {
  const meets = (check, { name, app }) => check.current && called(check) === name && (app === null || check.checkSuite?.app?.databaseId === app);
  const all = [...head.map((check) => ({ ...check, on: "head" })), ...test.map((check) => ({ ...check, on: "test_merge" }))];
  const checks = all.map((check) => {
    const done = check.context ? check.state : check.status === "COMPLETED" ? check.conclusion : "PENDING";
    const wanted = required.filter(({ name }) => name === called(check));
    return {
      name: called(check),
      on: check.on,
      app: check.checkSuite?.app?.name ?? null,
      workflow: run(check)?.workflow.name ?? null,
      state: OUTCOMES[done] ?? "failed",
      ...(!OUTCOMES[done] && { ended: done.toLowerCase() }),
      // GitHub does not say if its own answer looks at the app.
      required: wanted.length && !check.context ? wanted.some((one) => meets(check, one)) : check.isRequired,
      says: check.description ?? done.toLowerCase(),
      link: web(check.context ? check.targetUrl : check.detailsUrl ?? check.url),
      started: check.startedAt ?? check.createdAt ?? null,
      finished: check.completedAt ?? null,
    };
  });
  // If the test merge has checks at all, GitHub wants the required ones there.
  const where = test.length ? "test_merge" : "head";
  const open = required.filter((one) => !all.some((check) => check.on === where && meets(check, one)));
  // GitHub does not say which app wrote a commit status, so one of this name may be the right one. The same goes for one that is only on the other commit.
  const unclear = open.filter((one) => all.some((check) => check.context === one.name || (check.on !== where && meets(check, one))));
  const missing = open.filter((one) => !unclear.includes(one)).map(({ name }) => ({
    name, on: where, app: null, workflow: null, state: "missing", required: true,
    says: checks.some((check) => check.name === name) ? "Only another app or an older run reported under this name." : "It did not report yet.",
    link: null, started: null, finished: null,
  }));
  return {
    checks: [...checks, ...missing].sort((one, other) => ORDER.indexOf(one.state) - ORDER.indexOf(other.state) || other.required - one.required),
    clear: !unclear.length,
  };
}

/** `known` is whether these are all that have to pass. */
export function outcome(checks, known) {
  if (checks.some(({ state }) => state === "failed")) return "failed";
  if (checks.some(({ state }) => state === "running" || state === "missing")) return "waiting";
  if (!known) return null;
  if (!checks.length) return "none";
  const required = checks.filter((check) => check.required);
  return (required.length ? required : checks).every(({ state }) => state === "passed") ? "passed" : "passed_some_skipped";
}

/** One name for a check wherever it is named, so that the same one can be found again. */
const named = ({ name, on }) => `${name.slice(0, 80)}${on === "test_merge" ? " (test merge)" : ""}`;

/** The names of those that did not pass, for the question before a merge. */
export function notPassed(checks) {
  const names = checks.filter(({ state }) => ["failed", "missing", "running"].includes(state)).map(named);
  return [...names.slice(0, 20), ...(names.length > 20 ? [`and ${names.length - 20} more`] : [])].join("; ");
}

/** Only this says no to the work. After any other end somebody has to look, such as after a cancelled run or a service that broke. */
const SAYS_NO = "failure";

/**
 * What did not pass, by the reason. With `whole` false there can be more that nobody saw, so an empty list is unknown then.
 * One name can be there twice, such as after a second run for another event. The worst of them counts.
 */
export function apart(checks, whole) {
  const left = { failed: [], stopped: [], not_run: [] };
  for (const check of checks) {
    const { state, ended } = check;
    const where = state === "failed" ? (ended === SAYS_NO ? "failed" : "stopped") : ["missing", "skipped"].includes(state) ? "not_run" : null;
    if (where && !left[where].includes(named(check))) left[where].push(named(check));
  }
  const text = (all) => [...all.slice(0, 20), ...(all.length > 20 ? [`and ${all.length - 20} more`] : [])].join("; ");
  const running = checks.filter(({ state }) => state === "running").length;
  return {
    checks_running: whole || running ? running : null,
    checks_failed: whole || left.failed.length ? text(left.failed) : null,
    checks_stopped: whole ? text(left.stopped) : null,
    checks_not_run: whole ? text(left.not_run) : null,
  };
}

/** How many failed checks it tells about, and how much of a log it reads and says. */
const MOST_FAILED = 3;
const LONGEST_SAID = 4_000;

/**
 * The end of the log of each job that failed. Only a job of GitHub Actions has one that GitHub gives out. The words
 * are those of whatever ran there, so they are nothing but text.
 */
export async function whyFailed(host, repository, checks) {
  const job = new RegExp(`^https://[^/]+/${repository.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/actions/runs/\\d+/job/(\\d+)$`, "i");
  const failed = checks.filter(({ ended }) => ended === SAYS_NO);
  const first = failed.filter((check, at) => failed.findIndex((one) => named(one) === named(check)) === at);
  const all = [];
  for (const check of first.slice(0, MOST_FAILED)) {
    const { says, link } = check;
    const [, id] = link?.match(job) ?? [];
    const log = id && await textOf(host, `/repos/${repository}/actions/jobs/${id}/logs`).catch(() => null);
    const end = log ? endOf(log) : says;
    if (end) all.push({ name: named(check), says: end });
  }
  return all;
}

/** What a job printed until its last error. Behind that GitHub only cleans up. */
function endOf(log) {
  const lines = log.split(/\r?\n/).map((line) => line.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /, "").replace(/\x1b\[[\d;]*[A-Za-z]/g, ""));
  const last = lines.findLastIndex((line) => line.startsWith("##[error]"));
  const text = lines.slice(0, last < 0 ? lines.length : last + 1).join("\n").trim();
  return text.length > LONGEST_SAID ? `…${text.slice(1 - LONGEST_SAID)}` : text;
}

/** One that did not begin is newer than any time, and what GitHub lists first is the newer one of the same second. */
const QUEUED = "~";

/** Every run of the checks with one of these names on one commit, the newest first and 20 of each at most. None is left out, also if GitHub does not count it. */
export async function partsOf(host, repository, version, names) {
  const commit = `/repos/${repository}/commits/${version}`;
  const list = async (path, of = (page) => page) => {
    const all = [];
    for (let page = 1; page <= 10; page += 1) {
      const some = of(await send(host, "GET", `${commit}/${path}per_page=100&page=${page}`));
      all.push(...some);
      if (some.length < 100) return all;
    }
    throw new Error("This commit has too many checks to be sure about one.");
  };
  const statuses = await list("statuses?");
  const parts = [];
  for (const name of names) {
    const runs = (await list(`check-runs?check_name=${encodeURIComponent(name)}&filter=all&`, (page) => page.check_runs)).filter((one) => one.name === name);
    const messages = statuses.filter(({ context }) => context === name);
    parts.push(...[
      ...runs.map((one) => ({ run: `check-${one.id}`, at: one.started_at ?? QUEUED, said: one.status === "completed" ? one.conclusion : "pending", link: one.details_url ?? one.html_url })),
      // Each message about a commit has its own number, so a "pending" is over once another one follows.
      ...messages.filter(({ state }, at) => state !== "pending" || at === 0).map((one) => ({ run: `status-${one.id}`, at: one.created_at, said: one.state, link: one.target_url })),
    ].sort((one, other) => (one.at === other.at ? 0 : one.at < other.at ? 1 : -1)).slice(0, 20).map(({ run: id, said, link }) => {
      const state = OUTCOMES[said.toUpperCase()] ?? "failed";
      return { name, version, run: id, state, ...(["failed", "skipped"].includes(state) && { outcome: said }), ...(web(link) && { link }) };
    }));
  }
  return parts;
}
