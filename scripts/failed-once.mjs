// Whether a guarding test that failed once on `main` closes merging, for merge.mjs. docs/decisions/005-join.md has the reasons:
//
//   it passed on the other computer at the same commit, and then 20 times in a row at rest: merging stays open
//   it failed there again, passed nowhere else, or nobody repeated it yet:                  closed
//   it failed at a second commit of `main`:                                                 closed until its cause is known
//
// NOBODY WRITES DOWN WHAT CAME OUT, because all agents share one sign-in and a script could not tell a wrong word from a right one. The
// record is what GitHub keeps by itself: the check "Failed by chance" at the commit, the log of the other run, and the runs of
// repeat.yml. What GitHub does not say closes. The rule counts from the commit that brought this file to `main`.
import { CHANCE, readIssues } from "./chance-issues.mjs";
import { keyOf } from "./chance.mjs";
import { kindOf } from "./divide.mjs";
import { testsOf } from "./github/logs.mjs";
import { whatGuards } from "./guards.mjs";
import { ORIGINS, TRUNK } from "./trunk.mjs";
import { HIDDEN, lastLinux, PASSED_THE_WHOLE, WHOLES } from "./what-ran.mjs";

/** How often a test has to pass at rest. It is fixed here, so nobody chooses it after the first ones passed. */
export const TIMES = 20;
/** What repeats. Its whole file, because some tests fail only beside their neighbours, and the test alone if that takes too long. */
export const HOWS = ["whole file", "test alone"];
/** The steps of repeat.yml by which one sees what happened, also in a run that somebody stopped. */
export const STEPS = { measure: "Measure", play: "Play", say: "What came out" };
const FLOW = "repeat.yml", PATH = `.github/workflows/${FLOW}`;
/** What GitHub calls a run. Nothing else says which test it repeated. */
export const titleOf = ({ commit, how, key }) => `Repeat at ${commit}, ${how}: ${key}`;

/** Whether a test guards something, by the marks of its file, see guards.mjs. What nobody can read may guard something. */
export const isGuarding = ({ file, name }, text) => text === undefined || Boolean(whatGuards(file, text, name))
  // The mark of a module of a Rust program stands in a file of its own.
  || file.endsWith(".rs") && name.includes("::");

/** Whether something that guards failed in a whole run, by the lines that name its tests. `textOf` gives the text of a file. */
export function failedGuard(tests, textOf) {
  const failed = tests?.filter(line => /^(failed|FAIL) {2}|^\d+ of \d+ named {2}/.test(line)) ?? [];
  if (failed.length === 0) return true;
  return failed.some((line) => {
    const [is, step, name = ""] = line.split("  "), [, file, its] = /^\[\w+\] › (tests\/\S+\.spec\.ts):\d+:\d+ › (.+)$/.exec(name) ?? [];
    if (is === "FAIL") return kindOf(step) !== "lint";
    return !file || isGuarding({ file: `web/${file}`, name: its }, textOf(`web/${file}`));
  });
}

/** Whether these lines of a whole run say that this test passed there. A run that never played it can be green too. */
export function hasPassed(tests, { file, name, step, project, said }) {
  const program = /^---- (\S+) (.+) stdout ----$/m.exec(said ?? "");
  if (file.endsWith(".rs")) return program?.[2] === name && tests.includes(`passed  ${step}  ${program[1]} ${name}`);
  return tests.some(line => line.startsWith(`passed  ${step}  [${project}] › ${file.replace(/^web\//, "")}:`) && line.replace(/^.*?:\d+:\d+ › /, "") === name);
}

/** How a repeat ended. `jobs` has one for each of its attempts, because one that is started again would hide what the first one found. */
export function howItEnded({ status, conclusion, run_attempt: attempt }, jobs) {
  const all = jobs.map((job) => {
    const end = name => job.steps?.find(one => one.name === name && one.conclusion !== "skipped")?.conclusion;
    return { began: [STEPS.measure, STEPS.play].some(end), played: end(STEPS.play), said: end(STEPS.say) };
  });
  if (all.some(one => one.played === "failure" || one.said === "failure")) return "failed";
  if (status !== "completed") return "runs";
  if (conclusion === "success" && attempt === 1 && all.length === 1 && all[0].played === "success") return "passed";
  // Whoever stops a run could do that because they saw a failure. Its last step looks for one and also runs then.
  return all.length === attempt && all.every(one => !one.began || one.said === "success") ? "not played" : "unknown";
}

/**
 * Why the only failure of a test closes merging, or nothing. `its` has one record for each screen on which it failed at this commit. `isReal` says
 * that it was more than chance, as far as anybody can know, and not only that something is still missing.
 */
function whyClosed(hub, commit, its) {
  const all = hub.statusesOf(commit), of = context => all.filter(one => one.context === context && (one.state === "failure" || one.state === "success" && one.description.startsWith(PASSED_THE_WHOLE)));
  const good = WHOLES.find(context => of(context).length > 0 && of(context).every(one => one.state === "success"));
  if (!good) return WHOLES.some(context => of(context).length === 0) ? { why: "it has not passed on another computer yet, because only one has a result for this commit" } : { why: "it has not passed on another computer", isReal: true };
  const tests = hub.testsOf(lastLinux(all, good), commit);
  if (!tests) return { why: `nobody can read which tests "${good}" played there` };
  if (!its.every(one => hasPassed(tests, one))) return { why: `"${good}" is green there, but did not play this test`, isReal: true };
  const runs = hub.repeats(), key = keyOf(its[0]);
  if (!runs) return { why: "GitHub does not say how its repeats ended" };
  const from = Math.min(...all.filter(one => WHOLES.includes(one.context) && one.state === "failure").map(one => Date.parse(one.created_at))), isLater = run => Date.parse(run.created_at) >= from;
  const ended = runs.filter(run => run.isOurs && HOWS.some(how => run.display_title === titleOf({ commit, how, key }))).map(run => ({ run, is: hub.howItEnded(run) })), those = is => ended.filter(one => one.is === is && isLater(one.run));
  const [failed] = ended.filter(one => one.is === "failed"), [unknown] = those("unknown"), [running] = those("runs");
  if (failed) return { why: `it failed again when it was repeated at rest: ${failed.run.html_url}`, isReal: true };
  if (unknown) return { why: `nobody can say how a repeat ended that was stopped: ${unknown.run.html_url}` };
  // GitHub counts the runs of a workflow without a gap. Whoever takes a red one away leaves one.
  const later = runs.filter(isLater).map(run => run.run_number), before = Math.max(0, ...runs.filter(run => !isLater(run)).map(run => run.run_number));
  if (later.length > 0 && Math.max(...later) - before !== new Set(later).size) return { why: `a run of ${FLOW} that came after it is gone, and nobody can say what it found` };
  if (those("passed").length > 0) return undefined;
  if (running) return { why: `it is being repeated now: ${running.run.html_url}` };
  return { why: `nobody has repeated it at rest yet. This does: node scripts/repeat-at-rest.mjs ${commit} "${key}"` };
}

/** What closes `main` because of a guarding test that failed once: which test, at which commit and why. */
export function whatCloses(hub) {
  return [...Map.groupBy(hub.failures(), keyOf)].flatMap(([key, its]) => {
    const causes = hub.causesOf(key), last = its[0].commit, explains = at => causes.filter(one => hub.isBefore(at, one));
    const all = [...new Set([...its.map(one => one.commit), ...hub.earlier(key)])], open = all.filter(at => explains(at).length === 0), at = open[0] ?? last;
    const closes = why => why ? [{ key, at, why }] : [], those = its.filter(one => one.commit === at);
    if (open.length > 1) return closes(`it failed at ${open.length} commits, so its cause has to be known. A strictly reviewed change says it in its text and its review: "Cause of ${key}: <what it was>"`);
    if (open.length === 1) return closes(those.length > 0 ? whyClosed(hub, at, those)?.why : "only its issue still knows of that, so somebody has to look");
    // One that never was only chance needs more than its cause: a whole run has to be green with the repair in it.
    return hub.hasPassedSince(last, explains(last)) || !whyClosed(hub, last, those)?.isReal ? [] : closes("its cause is known, and now the whole run that found it has to be green with that change in it");
  });
}

const plain = text => text.replaceAll(/[*`]/g, "").trim();
/** Whether a text says what the cause of a test was, in a line of its own. */
export const saysCause = (text, key) => (text ?? "").split("\n").some((line) => {
  const says = plain(line).replace(/^[-#]+ */, ""), begin = `Cause of ${plain(key)}:`;
  return says.startsWith(begin) && /\w/.test(says.slice(begin.length));
});

/** How many commits of `main` it looks at. An issue also remembers older failures. */
const MOST = 100;
/** GitHub and Git, as far as the rule asks them. `gh`, `git` and `isBefore` are those of merge.mjs, `textAt` what a file said at a commit, and `strictYes` gives the strict reviews of a merged pull request that found nothing open. */
export function lookAt({ gh, git, isBefore, statusesOf, strictYes, textAt }) {
  const once = (what) => { let said; return () => said ??= { is: what() }; }, ask = what => JSON.parse(gh("api", what));
  const lines = (...args) => git(...args).split("\n").filter(Boolean);
  const graph = fields => JSON.parse(gh("api", "graphql", "-F", "owner={owner}", "-F", "name={repo}", "-f", `query=query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${fields.join(" ")}}}`)).data.repository;
  const start = lines("log", "--no-patch", "--first-parent", "--diff-merges=first-parent", "--diff-filter=A", "--format=%H", ORIGINS, "--", "scripts/failed-once.mjs").at(-1);
  const commits = start ? [...lines("rev-list", "--first-parent", "-n", String(MOST), `${start}..${ORIGINS}`), start].slice(0, MOST) : [];
  const jobsOf = id => ask(`repos/{owner}/{repo}/actions/runs/${id}/jobs?filter=all&per_page=100`).jobs;
  const failures = once(() => {
    if (commits.length === 0) return [];
    const its = `checkSuites(first:10,filterBy:{checkName:"${CHANCE}"}){pageInfo{hasNextPage} nodes{app{slug} checkRuns(first:10,filterBy:{checkName:"${CHANCE}",checkType:ALL}){pageInfo{hasNextPage} nodes{text}}}}`;
    const said = Object.values(graph(commits.map((commit, at) => `c${at}:object(oid:"${commit}"){...on Commit{oid ${its}}}`)));
    const isAll = one => one && !one.checkSuites.pageInfo.hasNextPage && one.checkSuites.nodes.every(suite => !suite.checkRuns.pageInfo.hasNextPage);
    if (said.length !== commits.length || !said.every(isAll)) throw new Error("GitHub does not say all that failed once, so nobody can tell whether a guarding test did.");
    return said.flatMap(({ oid, checkSuites }) => checkSuites.nodes.filter(one => one.app?.slug === "github-actions").flatMap(one => one.checkRuns.nodes).flatMap(({ text }) => {
      const [, its] = HIDDEN("again").exec(text ?? "") ?? [];
      if (!its) throw new Error(`The check "${CHANCE}" at ${oid} does not say which test failed, so nobody can tell whether it guards something.`);
      return JSON.parse(its);
    }).map(one => ({ ...one, commit: oid }))).filter(one => isGuarding(one, textAt(one.commit, one.file)));
  });
  const issues = once(() => readIssues(gh));
  /** The pull requests that came to `main` since the first of these failures, each with its text and the commit of its merge. */
  const merged = once(() => {
    const from = failures().is.at(-1).commit, asked = lines("log", "--no-patch", "--first-parent", "--format=%H %s", `${from}..${ORIGINS}`).map(line => /^(\w+) Merge pull request #(\d+) /.exec(line)).filter(Boolean);
    if (asked.length === 0) return [];
    const said = graph(asked.map(([, , number]) => `p${number}:pullRequest(number:${number}){number body mergeCommit{oid}}`));
    return asked.map(([, commit, number]) => ({ commit, ...said[`p${number}`] })).filter(one => one.mergeCommit?.oid === one.commit);
  });
  const repeats = once(() => {
    const states = new Set(lines("rev-list", "--first-parent", ORIGINS)), all = [];
    try {
      for (let page = 1; ; page++) {
        const { workflow_runs: some } = ask(`repos/{owner}/{repo}/actions/workflows/${FLOW}/runs?per_page=100&page=${page}`);
        all.push(...some);
        if (some.length < 100) break;
      }
    } catch {
      return undefined;
    }
    // A tag can be called like the branch, and the workflow at it can be anything. So the run has to come from a state of `main` itself.
    return all.map(run => ({ ...run, isOurs: run.event === "workflow_dispatch" && run.path === PATH && run.head_branch === TRUNK && states.has(run.head_sha) }));
  });
  return {
    failures: () => failures().is,
    /** Where it failed by what its issue remembers. */
    earlier: key => issues().is.filter(one => one.about.key === key).flatMap(one => one.about.commits).filter(at => isBefore(start, at) && isBefore(at, ORIGINS)),
    causesOf: key => merged().is.filter(one => saysCause(one.body, key) && strictYes(one.number).some(text => saysCause(text, key))).map(one => one.commit),
    hasPassedSince: (failed, causes) => WHOLES.filter(context => statusesOf(failed).some(one => one.context === context && one.state === "failure"))
      .every(context => commits.some(at => causes.some(cause => isBefore(cause, at)) && lastLinux(statusesOf(at), context)?.description.startsWith(PASSED_THE_WHOLE))),
    testsOf: (status, commit) => testsOf(gh, status, commit),
    repeats: () => repeats().is,
    howItEnded: run => howItEnded(run, jobsOf(run.id)),
    isBefore, statusesOf,
  };
}
