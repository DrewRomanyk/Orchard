// Whether a guarding test that failed once on `main` closes merging, for merge.mjs. docs/decisions/005-join.md has the reasons:
//
//   it passed on the other computer at the same commit, and then 20 times in a row at rest: merging stays open
//   it failed there again, passed nowhere else, or nobody repeated it yet:                  closed
//   it failed at a second commit of `main`, also for real or at rest:                       closed until its cause is known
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
import { readWhat } from "./try.mjs";
import { HIDDEN, lastLinux, ONLY_BY_CHANCE, PASSED_THE_WHOLE, WHOLES } from "./what-ran.mjs";

/** How often a test has to pass at rest. It is fixed here, so nobody chooses it after the first ones passed. */
export const TIMES = 20;
/** What repeats. Its whole file, because some tests fail only beside their neighbours, and the test alone if that takes too long. */
export const HOWS = ["whole file", "test alone"];
/** The steps of repeat.yml by which one sees what happened, also in a run that somebody stopped. */
export const STEPS = { measure: "Measure", play: "Play", say: "What came out" };
const FLOW = "repeat.yml", PATH = `.github/workflows/${FLOW}`;
/** What GitHub calls a run. Nothing else says which test it repeated. */
export const titleOf = ({ commit, how, key }) => `Repeat at ${commit}, ${how}: ${key}`;
const TITLE = new RegExp(`^Repeat at (?<commit>\\w+), (?:${HOWS.join("|")}): (?<key>.+)$`);

/** What a key names, as try.mjs reads it. Only tests of Rust and of the page can repeat, and none of a panel, which needs Safari's engine too. */
export function readKey(key, how) {
  const [, file, name] = /^(\S+) › (.+)$/.exec(key ?? "") ?? [];
  if (!file || !HOWS.includes(how)) throw new Error('Name the test as merge.mjs does: "<file> › <test>".');
  // Playwright writes the names of the groups around a test like that, and looks for them with spaces between.
  const what = readWhat({ tests: [how === HOWS[0] ? file : `${file} ${name.replaceAll(" › ", " ")}`] });
  if (!["rust", "page", "host"].includes(what.kind)) throw new Error("No script repeats a test of this kind.");
  return { ...what, name };
}
function canRepeat(key) {
  try {
    return Boolean(readKey(key, HOWS[0]));
  } catch {
    return false;
  }
}

/** Whether a test guards something, by the marks of its file, see guards.mjs. What nobody can read may guard something. */
export const isGuarding = ({ file, name }, text) => text === undefined || Boolean(whatGuards(file, text, name))
  // The mark of a module of a Rust program stands in a file of its own.
  || file.endsWith(".rs") && name.includes("::");

/** Each test that failed in a whole run, by the lines that name them: the step, the name, and the file of one of the page or the program of one of Rust. */
export const failuresIn = tests => tests.filter(line => line.startsWith("failed  ")).map((line) => {
  const [, step, ...rest] = line.split("  "), said = rest.join("  "), [, project, file, page] = /^\[(\w+)\] › (tests\/\S+\.spec\.ts):\d+:\d+ › (.+)$/.exec(said) ?? [];
  if (file) return { step, project, file: `web/${file}`, name: page };
  const [, program, name] = step.startsWith("Rust: ") && /^(\S+) (\S+)$/.exec(said) || [];
  return program ? { step, program, name } : { step, name: said };
});
/** Whether something that guards failed in a whole run. `textOf` gives the text of a file. */
export function failedGuard(tests, textOf) {
  // A step that failed without a test that failed, or did not name them all, may hide one.
  const steps = tests?.filter(line => /^FAIL {2}|^\d+ of \d+ named {2}/.test(line)) ?? [], failed = failuresIn(tests ?? []);
  return steps.length + failed.length === 0 || steps.some(line => !line.startsWith("FAIL  ") || kindOf(line.split("  ")[1]) !== "lint")
    || failed.some(one => !one.file || isGuarding(one, textOf(one.file)));
}

const programIn = said => /^---- (\S+) .+ stdout ----$/m.exec(said ?? "")?.[1];
/** Whether these lines of a whole run say that this test passed there. A run that never played it can be green too. */
export function hasPassed(tests, { file, name, step, project, said }) {
  if (file.endsWith(".rs")) return said?.includes(` ${name} stdout ----\n`) && tests.includes(`passed  ${step}  ${programIn(said)} ${name}`);
  return tests.some(line => line.startsWith(`passed  ${step}  [${project}] › ${file.replace(/^web\//, "")}:`) && line.replace(/^.*?:\d+:\d+ › /, "") === name);
}

/** How a repeat ended. `jobs` has one for each of its attempts, because one that is started again would hide what the first one found. */
export function howItEnded({ status, conclusion, run_attempt: attempt }, jobs) {
  const all = jobs.map((job) => {
    const end = name => job.steps?.find(one => one.name === name && one.conclusion !== "skipped")?.conclusion;
    return { began: [STEPS.measure, STEPS.play].some(end), played: end(STEPS.play), said: end(STEPS.say) };
  });
  // The last step says whether something failed. Without that it can be so, or this computer only did not play the test.
  if (all.some(one => one.said === "failure" || one.played === "failure" && one.said !== "success")) return "failed";
  if (status !== "completed") return "runs";
  if (conclusion === "success" && attempt === 1 && all.length === 1 && all[0].played === "success") return "passed";
  // Whoever stops a run could do that because they saw a failure. Its last step looks for one and also runs then.
  return all.length === attempt && all.every(one => !one.began || one.said === "success") ? "not played" : "unknown";
}

/**
 * Why a failure by chance closes merging, or nothing. `its` has one record for each screen and computer on which the test failed at this commit. `isEarly` says
 * that only something is missing which nobody has done yet. All else can be more than chance, also what nobody can read any more.
 */
function whyClosed(hub, commit, its) {
  const all = hub.statusesOf(commit), failedBy = new Set(its.map(one => one.by)), other = WHOLES.find(context => !failedBy.has(context));
  if (!other) return { why: "it has not passed on another computer" };
  // Each result of the other one counts, because a later one there would hide what the first one found.
  const results = all.filter(one => one.context === other && (one.state === "failure" || one.state === "success" && one.description.startsWith(PASSED_THE_WHOLE)));
  if (results.length === 0) return { why: "it has not passed on another computer yet, because only one has a result for this commit", isEarly: true };
  for (const status of results) {
    const tests = hub.testsOf(status, commit);
    if (!tests) return { why: `nobody can read which tests "${other}" played there` };
    if (!its.every(one => hasPassed(tests, one))) return { why: `it has not passed on another computer: "${other}" does not name it among those that passed there` };
  }
  const runs = hub.repeats(), key = keyOf(its[0]);
  if (!runs) return { why: "GitHub does not say how its repeats ended" };
  const from = Math.min(...all.filter(one => failedBy.has(one.context) && one.state === "failure").map(one => Date.parse(one.created_at))), isLater = run => Date.parse(run.created_at) >= from;
  const ended = runs.filter(run => run.isOurs && isLater(run) && TITLE.exec(run.display_title)?.groups.key === key).map(run => ({ run, at: TITLE.exec(run.display_title).groups.commit, is: hub.howItEnded(run) }));
  const unknown = ended.find(one => one.is === "unknown"), those = is => ended.filter(one => one.at === commit && one.is === is), [running] = those("runs");
  if (unknown) return { why: `nobody can say how a repeat ended that was stopped: ${unknown.run.html_url}` };
  // GitHub counts the runs of a workflow without a gap. Whoever takes a red one away leaves one.
  const later = runs.filter(isLater).map(run => run.run_number), before = Math.max(0, ...runs.filter(run => !isLater(run)).map(run => run.run_number));
  if (later.length > 0 && Math.max(...later) - before !== new Set(later).size) return { why: `a run of ${FLOW} that came after it is gone, and nobody can say what it found` };
  if (those("passed").length > 0) return undefined;
  if (running) return { why: `it is being repeated now: ${running.run.html_url}`, isEarly: true };
  if (!canRepeat(key)) return { why: `no script repeats a test of this kind, so the keeper of ${TRUNK} decides with the lead`, isEarly: true };
  return { why: `nobody has repeated it at rest yet. This plays it ${TIMES} times, a number that nobody can change, and one failure among them keeps ${TRUNK} closed: node scripts/repeat-at-rest.mjs ${commit} "${key}"`, isEarly: true };
}

/** Each repeat that failed, at whichever commit. Whoever takes another one by a slip has still seen the test fail. */
const redRepeats = hub => (hub.repeats() ?? []).flatMap((run) => {
  const its = run.isOurs && TITLE.exec(run.display_title)?.groups;
  return its && hub.isAbout(its) && hub.howItEnded(run) === "failed" ? [{ ...its, page: run.html_url }] : [];
});

/** What closes `main` because of a guarding test that failed once: which test, at which commit and why. Without a test nobody can read which it was. */
export function whatCloses(hub) {
  const chance = hub.failures().map(one => ({ ...one, key: keyOf(one) })), red = redRepeats(hub), real = hub.reals();
  // As long as no later whole run of that computer has ended it, it is the same break, however many commits saw it.
  const breaks = real.filter(one => !real.some(older => older.key === one.key && older.commit !== one.commit && hub.isBefore(older.commit, one.commit) && !hub.isEnded(older, one.commit)));
  // Without a name it may be any test. That says nothing of a single failure, but it can hide the second one.
  const seen = [...chance, ...red, ...breaks], nameless = breaks.filter(one => !one.key), hides = new Set(seen.map(one => one.commit)).size > 1;
  const hidden = hides ? nameless.map(({ commit, by }) => ({ at: commit, why: `"${by}" is red there, nobody can read which tests that were, and one of them may have failed at another commit too. That whole run has to run again` })) : [];
  return [...hub.unread(), ...hidden, ...[...new Set(seen.flatMap(one => one.key ?? []))].flatMap((key) => {
    const at = (some, commit) => some.filter(one => one.key === key && one.commit === commit), closes = (commit, why) => why ? [{ key, at: commit, why }] : [];
    const all = [...new Set([...seen.filter(one => one.key === key).map(one => one.commit), ...hub.earlier(key)])];
    const causes = hub.causesOf(key, all), explains = commit => causes.filter(one => hub.isBefore(commit, one)), open = all.filter(commit => explains(commit).length === 0);
    if (open.length > 1) return closes(open.find(commit => !open.some(one => one !== commit && hub.isBefore(commit, one))), `it failed at ${open.length} commits, so its cause has to be known. A strictly reviewed change says it in its text and its review: "Cause of ${key}: <what it was>"`);
    const why = (commit) => {
      const [again] = at(red, commit), its = at(chance, commit), isReal = at(real, commit).length > 0;
      if (again) return { why: `it failed again when it was repeated at rest: ${again.page}` };
      if (its.length === 0) return isReal ? undefined : { why: "only its issue still knows of that, so somebody has to look" };
      return isReal ? { why: "it has not passed on another computer" } : whyClosed(hub, commit, its);
    };
    // One that only was real is over once a later whole run passed. Until then merge.mjs closes for that.
    if (open.length === 1) return closes(open[0], why(open[0])?.why);
    // One that never was only chance needs more than its cause: a whole run has to be green with the repair in it.
    const left = all.find(commit => (at(real, commit).length > 0 || !(why(commit) ?? { isEarly: true }).isEarly) && !hub.hasPassedSince(commit, explains(commit)));
    return left ? closes(left, "its cause is known, and now the whole run that found it has to be green with that change in it") : [];
  })];
}
/** The failures by chance that no issue remembers yet. After some days nobody would know of them any more. */
export const unremembered = hub => hub.failures().filter(one => !hub.earlier(keyOf(one)).includes(one.commit));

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
  /** The file of a program of tests, if only one is called like it. */
  const fileOf = (program, commit) => {
    const its = lines("ls-tree", "-r", "--name-only", commit).filter(file => file.endsWith(`/${program}.rs`));
    return its.length === 1 ? its[0] : undefined;
  };
  const records = once(() => {
    if (commits.length === 0) return { unread: [], reals: [], said: [], failures: [] };
    const its = `checkSuites(first:10,filterBy:{checkName:"${CHANCE}"}){pageInfo{hasNextPage} nodes{app{slug} checkRuns(first:10,filterBy:{checkName:"${CHANCE}",checkType:ALL}){pageInfo{hasNextPage} nodes{text}}}}`;
    const said = Object.values(graph(commits.map((commit, at) => `c${at}:object(oid:"${commit}"){...on Commit{oid status{contexts{context state description targetUrl}} ${its}}}`)));
    if (said.length !== commits.length || !said.every(Boolean)) throw new Error("GitHub does not say what failed once, so nobody can tell whether a guarding test did.");
    const unread = [], all = said.flatMap(({ oid, checkSuites }) => {
      if (checkSuites.pageInfo.hasNextPage || checkSuites.nodes.some(suite => suite.checkRuns.pageInfo.hasNextPage)) unread.push({ at: oid, why: "GitHub has more records of tests that failed once than this script reads" });
      return checkSuites.nodes.filter(one => one.app?.slug === "github-actions").flatMap(one => one.checkRuns.nodes).flatMap(({ text }) => {
        const [, its] = HIDDEN("again").exec(text ?? "") ?? [];
        if (!its) unread.push({ at: oid, why: `the check "${CHANCE}" does not say which test failed` });
        return JSON.parse(its ?? "[]");
      }).map(one => ({ ...one, commit: oid }));
    });
    // The status comes first, and which tests it means follows. Until that is there, or if it never comes, one of them may guard something.
    for (const { oid, status } of said) for (const { context, state, description } of status?.contexts ?? []) {
      const [, count] = new RegExp(`^${ONLY_BY_CHANCE}: (\\d+) `).exec(description ?? "") ?? [];
      if (WHOLES.includes(context) && state === "FAILURE" && count && new Set(all.filter(one => one.commit === oid && one.by === context).map(keyOf)).size < Number(count))
        unread.push({ at: oid, why: `"${context}" is red by chance, and GitHub does not have yet which tests that were. If that stays so for some minutes, that whole run has to run again` });
    }
    // Which tests failed for real stands only in the log.
    const reals = said.flatMap(({ oid, status }) => (status?.contexts ?? []).flatMap(({ context, state, description, targetUrl }) => {
      if (!WHOLES.includes(context) || state !== "FAILURE" || description?.startsWith(ONLY_BY_CHANCE)) return [];
      const tests = testsOf(gh, { target_url: targetUrl }, oid);
      if (!tests) return [{ commit: oid, by: context }];
      const isHeld = one => all.some(held => held.commit === oid && held.by === context && held.name === one.name && (one.file ? held.file === one.file && held.project === one.project : programIn(held.said) === one.program));
      return failuresIn(tests).filter(one => !isHeld(one)).map((one) => {
        const file = one.file ?? (one.program && (all.find(held => held.name === one.name && programIn(held.said) === one.program)?.file ?? fileOf(one.program, oid)));
        return { commit: oid, by: context, name: one.name, file, key: file ? keyOf({ file, name: one.name }) : `${one.step} › ${one.program ? `${one.program} ` : ""}${one.name}` };
      });
    })).filter(one => !one.file || isGuarding(one, textAt(one.commit, one.file)));
    return { unread, reals, said, failures: all.filter(one => isGuarding(one, textAt(one.commit, one.file))) };
  });
  const issues = once(() => readIssues(gh));
  /** The pull requests that came to `main` after a commit, each with its text and the commit of its merge. What somebody wrote only after the merge has no reader. */
  const merged = new Map(), mergedSince = (from) => {
    if (merged.has(from)) return merged.get(from);
    const asked = lines("log", "--no-patch", "--first-parent", "--format=%H %s", `${from}..${ORIGINS}`).map(line => /^(\w+) Merge pull request #(\d+) /.exec(line)).filter(Boolean), its = [];
    for (let at = 0; at < asked.length; at += 100) {
      const some = asked.slice(at, at + 100), said = graph(some.map(([, , number]) => `p${number}:pullRequest(number:${number}){number body lastEditedAt mergedAt mergeCommit{oid}}`));
      its.push(...some.map(([, commit, number]) => ({ commit, ...said[`p${number}`] })).filter(one => one.mergeCommit?.oid === one.commit && !(Date.parse(one.lastEditedAt) > Date.parse(one.mergedAt))));
    }
    merged.set(from, its);
    return its;
  };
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
  const ended = new Map();
  return {
    failures: () => records().is.failures,
    /** Those that failed again when a check tried them, or that no check tries again, and one without a name for a run whose log nobody can read. */
    reals: () => records().is.reals,
    /** What nobody can read of that, each with its commit. */
    unread: () => records().is.unread,
    /** Whether a whole run of the same computer ended a real failure before or at this commit, as merge.mjs sees it. */
    isEnded: ({ commit, by }, at) => records().is.said.some(({ oid, status }) => oid !== commit && isBefore(commit, oid) && isBefore(oid, at)
      && status?.contexts.some(one => one.context === by && (one.state === "SUCCESS" && one.description?.startsWith(PASSED_THE_WHOLE) || one.state === "FAILURE" && one.description?.startsWith(ONLY_BY_CHANCE)))),
    /** Where it failed by what its issue remembers. */
    earlier: key => issues().is.filter(one => one.about.key === key).flatMap(one => one.about.commits).filter(at => isBefore(start, at) && isBefore(at, ORIGINS)),
    causesOf: (key, failed) => mergedSince(failed.reduce((first, at) => isBefore(at, first) ? at : first)).filter(one => saysCause(one.body, key) && strictYes(one.number).some(text => saysCause(text, key))).map(one => one.commit),
    hasPassedSince: (failed, causes) => {
      const its = WHOLES.filter(context => statusesOf(failed).some(one => one.context === context && one.state === "failure"));
      // A repeat can fail where no whole run did.
      return (its.length > 0 ? its : WHOLES).every(context => commits.some(at => causes.some(cause => isBefore(cause, at)) && lastLinux(statusesOf(at), context)?.description.startsWith(PASSED_THE_WHOLE)));
    },
    testsOf: (status, commit) => testsOf(gh, status, commit),
    repeats: () => repeats().is,
    /** Whether the rule looks at this test and commit of a repeat. */
    isAbout: ({ commit, key }) => commits.includes(commit) && isGuarding({ file: key.split(" › ")[0], name: key.slice(key.indexOf(" › ") + 3) }, textAt(commit, key.split(" › ")[0])),
    howItEnded: (run) => {
      if (!ended.has(run.id)) ended.set(run.id, howItEnded(run, jobsOf(run.id)));
      return ended.get(run.id);
    },
    isBefore, statusesOf,
  };
}
