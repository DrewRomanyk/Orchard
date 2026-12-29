// Whether a guarding test that failed once on `main` closes merging, for merge.mjs. docs/decisions/005-join.md has the reasons:
//
//   it passed on the other computer at the same commit:          merging stays open, and somebody has to repeat it at once, 20 times at rest
//   it failed in one of these:                                   closed until the repair is in
//   it passed nowhere else, also without a result there yet:     closed
//   it failed a second time, also for real or at rest:           closed until its cause is known
//
// EVERY RESULT OF A WHOLE RUN COUNTS, also one that a later try at the same commit replaced, and only this file decides by them. What
// nobody can read is no pass and no failure but a value of its own, and each question takes it as whatever closes. Each reason to close is
// asked by itself, so a newer failure never hides what an older one still needs.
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
import { PROJECTS, readWhat } from "./try.mjs";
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
/** The kind of a step. One that has another name by now stands in older logs, and may have played tests. */
function kindThen(step) {
  try {
    return kindOf(step);
  } catch {
    return undefined;
  }
}
const isRed = (tests, step) => tests.some(one => one === `FAIL  ${step}` || one.startsWith(`failed  ${step}  `));
/** The steps that played tests and failed there without a name for each that failed. */
const namelessIn = tests => tests.flatMap((line) => {
  const [, step] = /^(?:FAIL|\d+ of \d+ named) {2}(.+)$/.exec(line) ?? [];
  return step && !["build", "lint"].includes(kindThen(step)) && !/^(Repository|Skill pack)$/.test(step) && isRed(tests, step) ? [step] : [];
});
export const hasNameless = tests => namelessIn(tests).length > 0;
const stepOf = line => /^(?:\w+|not \w+|\d+ of \d+ named) {2}(.+?)(?: {2}|$)/.exec(line)?.[1];
/** Whether a test of this step can have failed in a red run whose log does not say so: it lacks names there, or nobody can read anything of it. */
const canHide = (tests, step) => !tests || namelessIn(tests).includes(step) || !tests.some(line => stepOf(line) === step);
/** Whether Safari's engine failed there without all names. It plays artifacts.spec.ts too, which has its lines in the step of the other engine. */
const hidesInSafari = tests => namelessIn(tests).some(step => step.startsWith("Browser: test:panel"));
/** Whether this step passed there. With `isNameless` only if it does not name all its tests. */
const isGreen = (tests, step, isNameless = false) => !isRed(tests, step) && tests.some(line => stepOf(line) === step && (isNameless ? /^(pass|\d+ of \d+ named) / : /^(pass|passed|\d+ of \d+ named) /).test(line));
/** The steps that failed and name no test because they play none, such as a build, without which none could play. How the code is written is no such step. */
const testlessIn = tests => tests.filter(line => line.startsWith("FAIL  ")).map(stepOf).filter(step => kindThen(step) !== "lint" && !namelessIn(tests).includes(step));

/** The program of a test of Rust, as a log or what it said names it. */
const programOf = ({ program, name, said }) => program ?? (said?.includes(` ${name} stdout ----\n`) ? /^---- (\S+) .+ stdout ----$/m.exec(said)?.[1] : undefined);
/** Whether these lines of a whole run say that this test passed there. A run that never played it can be green too. */
export function hasPassed(tests, one) {
  const { file, name, step, project } = one, program = programOf(one);
  if (!file && !program) return tests.includes(`passed  ${step}  ${name}`);
  if (!file || file.endsWith(".rs")) return program !== undefined && tests.includes(`passed  ${step}  ${program} ${name}`);
  return tests.some(line => line.startsWith(`passed  ${step}  [${project}] › ${file.replace(/^web\//, "")}:`) && line.replace(/^.*?:\d+:\d+ › /, "") === name);
}

const UNKNOWN = ["passed", "failed", "skipped", "gone"];
/** Some of the tests that a step played have no line there, so nobody knows how one of these ended, also in a green step. */
const lacksNames = tests => tests.some(line => /^\d+ of \d+ named {2}/.test(line));
/** Each way in which this test can have ended in a whole run, by its lines. More than one means that nobody knows, and "gone" that it was not there. */
export function endsOf(tests, one) {
  if (!tests) return UNKNOWN;
  const said = Object.entries({ passed: "passed", failed: "failed", skipped: "skipped", "not tried": "skipped" }).filter(([is]) => hasPassed(tests.filter(line => line.startsWith(`${is}  `)).map(line => line.replace(is, "passed")), one)).map(([, end]) => end);
  if (said.length > 0) return said;
  if (namelessIn(tests).includes(one.step)) return UNKNOWN;
  if (!isGreen(tests, one.step, true)) return ["gone"];
  return lacksNames(tests.filter(line => stepOf(line) === one.step)) ? ["passed", "skipped", "gone"] : ["passed", "gone"];
}
const isOnly = (ends, end) => ends.every(one => one === end);

/** The screens on which a test of the page plays, as web/playwright.config.ts says. */
export const screensOf = ({ file, name }) => file.endsWith("/notices.spec.ts") || name.includes("a change during the tap (keyboard)") ? ["desktop"] : PROJECTS;
/**
 * Whether a red log that does not name all that failed still says enough of this test: nothing is missing in its step, or it names the test,
 * however that ended. Then it hides nothing of it, because one that it names as failed counts by itself. One of the page counts as one on all
 * screens, so each needs a line.
 */
export function isNamed(tests, one) {
  if (one.file?.endsWith("/artifacts.spec.ts") && hidesInSafari(tests)) return false;
  if (!canHide(tests, one.step)) return true;
  const all = tests.map(line => line.replace(/^(skipped|failed|not tried) {2}/, "passed  "));
  return one.file?.startsWith("web/") ? screensOf(one).every(project => hasPassed(all, { ...one, project })) : hasPassed(all, one);
}

/** How a repeat ended. `jobs` has one for each of its attempts. Each that is over speaks for itself, because one that is started again would hide what the first one found. */
export function howItEnded({ status, conclusion, run_attempt: attempt }, jobs) {
  const isDone = status === "completed", all = jobs.map((job) => {
    const end = name => job.steps?.find(one => one.name === name && one.conclusion !== "skipped")?.conclusion;
    return { isOver: isDone || job.status === "completed" || job.run_attempt < attempt, began: [STEPS.measure, STEPS.play].some(end), played: end(STEPS.play), said: end(STEPS.say) };
  }), over = all.filter(one => one.isOver);
  // The last step says whether something failed. Without that it can be so, or this computer only did not play the test.
  if (all.some(one => one.said === "failure" || one.played === "failure" && one.said !== "success")) return "failed";
  if (isDone && conclusion === "success" && attempt === 1 && all.length === 1 && all[0].played === "success") return "passed";
  // Whoever stops a run could do that because they saw a failure. Its last step looks for one and also runs then.
  if (over.length < (isDone ? attempt : attempt - 1) || over.some(one => one.began && one.said !== "success")) return "unknown";
  return isDone ? "not played" : "runs";
}

/**
 * Why a failure by chance closes merging, or nothing. `its` has one record for each screen and computer on which the test failed at this commit. `isEarly` says
 * that only something is missing which nobody has done yet. All else can be more than chance, also what nobody can read any more. With `isOpen`
 * merging goes on, and somebody has to do what it says.
 */
function whyClosed(hub, commit, its) {
  const all = hub.statusesOf(commit), failedBy = new Set(its.map(one => one.by)), other = WHOLES.find(context => !failedBy.has(context));
  if (!other) return { why: "it has not passed on another computer" };
  // Each result of the other one counts, because a later one there would hide what the first one found.
  const results = all.filter(one => one.context === other && (one.state === "failure" || one.state === "success" && one.description.startsWith(PASSED_THE_WHOLE)));
  if (results.length === 0) return { why: `it has not passed on another computer yet, because only one has a result for this commit. Get the result of the other one first, because that alone can open it again: gh run list --commit ${commit} shows its run, and gh run rerun <its ID> starts one again that was cut` };
  for (const status of results) {
    const tests = hub.testsOf(status, commit);
    if (!tests) return { why: `nobody can read which tests "${other}" played there` };
    if (!its.every(one => isOnly(endsOf(tests, one), "passed"))) return { why: `it has not passed on another computer: "${other}" does not name it among those that passed there` };
  }
  const runs = hub.repeats(), key = keyOf(its[0]);
  const from = Math.min(...all.filter(one => failedBy.has(one.context) && one.state === "failure").map(one => Date.parse(one.created_at))), isLater = run => Date.parse(run.created_at) >= from;
  const ended = runs.filter(run => run.isOurs && isLater(run) && TITLE.exec(run.display_title)?.groups.key === key).map(run => ({ run, at: TITLE.exec(run.display_title).groups.commit, is: hub.howItEnded(run) }));
  const unknown = ended.find(one => one.is === "unknown"), those = is => ended.filter(one => one.at === commit && one.is === is), [running] = those("runs");
  if (unknown) return { why: `nobody can say how a repeat ended that was stopped: ${unknown.run.html_url}` };
  // GitHub counts the runs of a workflow without a gap. Whoever takes a red one away leaves one.
  const later = runs.filter(isLater).map(run => run.run_number), before = Math.max(0, ...runs.filter(run => !isLater(run)).map(run => run.run_number));
  if (later.length > 0 && Math.max(...later) - before !== new Set(later).size) return { why: `a run of ${FLOW} that came after it is gone, and nobody can say what it found` };
  if (those("passed").length > 0) return undefined;
  if (running) return { why: `it is being repeated now: ${running.run.html_url}`, isEarly: true, isOpen: true };
  if (!canRepeat(key)) return { why: `it has to be repeated at rest, and no script repeats a test of this kind, so the keeper of ${TRUNK} decides with the lead`, isEarly: true };
  return { why: `nobody has repeated it at rest yet, and it has to be done at once. This plays it ${TIMES} times, a number that nobody can change, and one failure among them closes ${TRUNK}: node scripts/repeat-at-rest.mjs ${commit} "${key}"`, isEarly: true, isOpen: true };
}

/** Each repeat that ended like this, at whichever commit. Whoever takes another one by a slip has still seen the test fail. */
const repeatsThat = (end, hub) => hub.repeats().flatMap((run) => {
  const its = run.isOurs && TITLE.exec(run.display_title)?.groups;
  return its && hub.isAbout(its) && hub.howItEnded(run) === end ? [{ ...its, page: run.html_url }] : [];
});

/** What closes `main` because of a guarding test that failed once: which test, at which commit and why. Without a test nobody can read which it was, and without a commit nobody knows of any. What has `isOpen` closes nothing yet. */
export function whatCloses(hub) {
  if (!hub.repeats()) return [...hub.unread(), { why: "GitHub does not say how the repeats at rest ended" }];
  const chance = hub.failures().map(one => ({ ...one, key: keyOf(one) })), red = repeatsThat("failed", hub), lost = repeatsThat("unknown", hub), real = hub.reals();
  // As long as the test has not passed on that computer in between, it is the same break, however many commits saw it.
  const isOlder = (one, other) => one.commit === other.commit ? one.by === other.by && one.created_at < other.created_at : hub.isBefore(one.commit, other.commit);
  const breaks = real.filter((one) => {
    const older = real.filter(other => other.key === one.key && isOlder(other, one)), own = older.filter(other => other.by === one.by && other.project === one.project);
    const some = own.length > 0 ? own : older, last = some.filter(other => !some.some(later => isOlder(other, later)));
    // Where only the other computer or screen saw it before, a pass on this one also shows that this is a new one.
    return last.length === 0 || last.some(other => hub.isEnded(other, one) || own.length === 0 && hub.isEnded({ ...other, by: one.by, project: one.project, created_at: "" }, one));
  });
  const seen = [...chance, ...red, ...breaks];
  // Without all names it may be any test that its log does not name. That says nothing of a single failure, but it can hide the second one, unless
  // the other is of the same break. A break ends with a pass on either of their computers.
  const isEndedBetween = (older, later, one) => [older.by, later.by].some(by => hub.isEnded({ ...one, status: older.status, commit: older.commit, by, created_at: by === older.by ? older.created_at : "" }, later));
  const isAnother = (one, other) => {
    if (one.commit === other.commit && one.by !== other.by) return false;
    if (chance.includes(other) && one.commit === other.commit) return hub.triesOf(other).some(at => at !== one.created_at);
    return !real.includes(other) || (isOlder(one, other) ? isEndedBetween(one, other, other) : isOlder(other, one) && isEndedBetween(other, one, other));
  };
  // What a repeat found has only the key of its test. The whole run that found it first knows the rest.
  const named = real.filter(one => one.key), nameless = real.filter(one => !one.key && !one.testless);
  const whole = other => other.step ? other : { ...[...chance, ...real].find(one => one.key === other.key), ...other };
  const isHiding = one => seen.some(other => other.key && !hub.isNamedIn(one, whole(other)) && isAnother(one, other)) || nameless.some(other => isAnother(one, other));
  const hidden = nameless.filter(isHiding).map(({ commit, by }) => ({ at: commit, why: `"${by}" is red there, nobody can read which tests that were, and one of them may have failed at another commit too. If that stays so for some minutes, the keeper of ${TRUNK} decides with the lead` }));
  // One that is real closes until a later pass of the same computer, also if nobody knows what failed. The first of a break says since when.
  const still = real.filter(one => !hub.isOver(one)), first = some => some.find(one => !some.some(other => isOlder(other, one)));
  const mute = WHOLES.map(by => first(still.filter(one => !one.key && one.by === by && !hidden.some(other => other.at === one.commit)))).filter(Boolean)
    .map(({ commit, by, testless }) => ({ at: commit, why: `"${by}" is red there, ${testless ?? "nobody can read which tests that were"}, and it has not passed since` }));
  return [...hub.unread(), ...hidden, ...mute, ...[...new Set([...seen, ...lost].flatMap(one => one.key ?? []))].flatMap((key) => {
    const at = (some, commit) => some.filter(one => one.key === key && one.commit === commit), closes = (commit, why, isOpen = false) => why ? [{ key, at: commit, why, isOpen }] : [];
    const all = [...new Set([...seen.filter(one => one.key === key).map(one => one.commit), ...hub.earlier(key)])];
    // One break counts once, but each computer that saw it and each repeat that nobody can read still needs its own pass.
    const every = [...new Set([...all, ...[...named, ...lost].filter(one => one.key === key).map(one => one.commit)])];
    const causes = hub.causesOf(key, every), explains = commit => causes.filter(one => one !== commit && hub.isBefore(commit, one)), open = all.filter(commit => explains(commit).length === 0);
    // A run that somebody started again can fail again at the same commit. What both computers saw there is one failure.
    const timesAt = commit => Math.max(1, ...WHOLES.map(by => new Set([...at(breaks, commit).filter(one => one.by === by).map(one => one.created_at), ...at(chance, commit).filter(one => one.by === by).flatMap(one => hub.triesOf(one))]).size));
    const times = open.map(timesAt).reduce((sum, one) => sum + one, 0);
    if (times > 1) return closes(open.find(commit => !open.some(one => one !== commit && hub.isBefore(commit, one))), `it failed ${open.length > 1 ? `at ${open.length} commits` : `${times} times at this commit`}, so its cause has to be known. A strictly reviewed change says it in its text and its review: "Cause of ${key}: <what it was>"`);
    const why = (commit) => {
      const [again] = at(red, commit), its = at(chance, commit), isReal = at(named, commit).length > 0;
      if (again) return { why: `it failed again when it was repeated at rest: ${again.page}` };
      if (its.length === 0) return isReal ? undefined : { why: "only its issue still knows of that, so somebody has to look" };
      return isReal ? { why: "it has not passed on another computer" } : whyClosed(hub, commit, its);
    };
    const now = open.length === 1 ? why(open[0]) : undefined;
    if (now && !now.isOpen) return closes(open[0], now.why);
    // One that never was only chance needs more than its cause: each computer that saw it fail, or may have, has to be green with the repair in it.
    const left = every.find(commit => explains(commit).length > 0 && (at(named, commit).length > 0 || !(why(commit) ?? { isEarly: true }).isEarly) && !hub.hasPassedSince(commit, explains(commit), {
      key, by: [...at(chance, commit), ...at(named, commit), ...nameless.filter(one => one.commit === commit && !hub.isNamedIn(one, whole({ key })))].map(one => one.by) }));
    if (left) return closes(left, "its cause is known, and now the whole run that found it has to be green with that change in it");
    const [unknown] = lost.filter(one => one.key === key && explains(one.commit).length === 0);
    if (unknown) return closes(unknown.commit, `nobody can say how a repeat ended that was stopped: ${unknown.page}`);
    // With its cause known, `left` has asked for more than this.
    const last = first(still.filter(one => one.key === key && explains(one.commit).length === 0));
    if (last) return closes(last.commit, `it failed again when a check tried it, and "${last.by}" has not passed since`);
    return closes(now && open[0], now?.why, true);
  })];
}
/** The failures by chance that no issue remembers yet. After some days nobody would know of them any more. */
export const unremembered = hub => hub.failures().filter(one => !hub.earlier(keyOf(one)).includes(one.commit));

const plain = text => text.replaceAll(/[*`]/g, "").trim();
/** Whether a text says what the cause of a test was, in a line of its own. */
export const saysCause = (text, key) => (text ?? "").split("\n").some((line) => {
  const says = plain(line).replace(/^[-#]+ */, ""), begin = `Cause of ${plain(key)}:`;
  // Somebody may repeat the words of the refusal, which leave a place for the cause.
  return says.startsWith(begin) && /\w/.test(says.slice(begin.length).replaceAll(/<[^>]*>/g, ""));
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
  /** The commits at which a whole run began more than once, or may have. There the last status hides what an earlier one said. */
  const isRepeated = once(() => {
    const flows = ["check.yml", "github.yml"].map(flow => ask(`repos/{owner}/{repo}/actions/workflows/${flow}/runs?branch=${TRUNK}&per_page=100`));
    return new Set(commits.filter(at => flows.some(({ total_count: total, workflow_runs: runs }) => {
      const its = runs.filter(one => one.head_sha === at);
      return its.length === 0 ? total > runs.length : its.length > 1 || its[0].run_attempt > 1;
    })));
  });
  const jobsOf = id => ask(`repos/{owner}/{repo}/actions/runs/${id}/jobs?filter=all&per_page=100`).jobs;
  /** The file of a program of tests, if only one is called like it. Many files of the code itself share a name with one, and are none. The tests inside a crate go by its first file. */
  const fileOf = (program, commit) => {
    const its = lines("ls-tree", "-r", "--name-only", commit).filter(file => /^(journeys|crates\/[^/]+\/tests)\/[^/]+$/.test(file) && file.endsWith(`/${program}.rs`) || file.replace(/^crates\/(\w+)\/src\/lib\.rs$/, "orchard_$1") === program);
    return its.length === 1 ? its[0] : undefined;
  };
  // Several questions read the same log.
  const logs = new Map(), readTests = (status, commit) => {
    const its = `${commit} ${status.target_url} ${status.created_at}`;
    if (!logs.has(its)) logs.set(its, testsOf(gh, status, commit));
    return logs.get(its);
  };
  const isSame = (one, held) => held.name === one.name && (one.program ? programOf(held) === one.program : held.file === one.file && held.project === one.project);
  /** A test as a log names it, with its file if somebody knows it, and what everything else calls it. */
  const withKey = (one, commit, records) => {
    const file = one.file ?? (one.program && (records.find(held => isSame(one, held))?.file ?? fileOf(one.program, commit)));
    return { ...one, file, key: file ? keyOf({ file, name: one.name }) : `${one.step} › ${one.program ? `${one.program} ` : ""}${one.name}` };
  };
  /** The tests that failed in a whole run by its log, without those that these records have of this try. One without a name stands for what nobody can read. */
  const named = (status, commit, records) => {
    const tests = readTests(status, commit), nameless = { commit, by: status.context, created_at: status.created_at, status };
    // A red log that names nothing red says as little as one that nobody can read.
    if (!tests?.some(line => /^(FAIL|failed) {2}/.test(line))) return [nameless];
    const left = failuresIn(tests).filter(one => !records.some(held => held.commit === commit && held.by === status.context && held.created_at === status.created_at && isSame(one, held)));
    // The check says what is only chance. Where it does not, although each test that failed there passed on another try, too many failed or a part is missing.
    const isMore = left.length === 0 && !status.description?.startsWith(ONLY_BY_CHANCE) && !tests.some(line => line.startsWith("FAIL  ") && kindThen(stepOf(line)) === "lint");
    const why = testlessIn(tests).length > 0 ? "so not every test could play" : isMore ? "and its check does not call that chance alone" : undefined;
    return [...hasNameless(tests) ? [nameless] : why ? [{ ...nameless, testless: why }] : [], ...left.map(one => ({ ...nameless, ...withKey(one, commit, records) }))];
  };
  const records = once(() => {
    if (commits.length === 0) return { unread: [], reals: [], said: [], failures: [] };
    const its = `checkSuites(first:10,filterBy:{checkName:"${CHANCE}"}){pageInfo{hasNextPage} nodes{app{slug} checkRuns(first:10,filterBy:{checkName:"${CHANCE}",checkType:ALL}){pageInfo{hasNextPage} nodes{text completedAt}}}}`;
    const answers = Object.values(graph(commits.map((commit, at) => `c${at}:object(oid:"${commit}"){...on Commit{oid status{contexts{context state description targetUrl createdAt}} ${its}}}`)));
    if (answers.length !== commits.length || !answers.every(Boolean)) throw new Error("GitHub does not say what failed once, so nobody can tell whether a guarding test did.");
    const said = answers.map(({ status, ...one }) => ({ ...one, results: (isRepeated().is.has(one.oid) ? statusesOf(one.oid)
      : (status?.contexts ?? []).map(({ state, targetUrl, createdAt, ...its }) => ({ ...its, state: state.toLowerCase(), target_url: targetUrl, created_at: createdAt }))).filter(its => WHOLES.includes(its.context)) }));
    // A record names no try. It comes right after the status of its own, and that of another try says nothing of what failed there.
    const tryOf = (results, by, completedAt) => {
      const reds = results.filter(one => one.context === by && one.state === "failure");
      return reds.length === 1 ? reds[0] : reds.find(one => Date.parse(one.created_at) <= Date.parse(completedAt));
    };
    const unread = [], all = said.flatMap(({ oid, results, checkSuites }) => {
      if (checkSuites.pageInfo.hasNextPage || checkSuites.nodes.some(suite => suite.checkRuns.pageInfo.hasNextPage)) unread.push({ at: oid, why: "GitHub has more records of tests that failed once than this script reads" });
      return checkSuites.nodes.filter(one => one.app?.slug === "github-actions").flatMap(one => one.checkRuns.nodes).flatMap(({ text, completedAt }) => {
        const [, its] = HIDDEN("again").exec(text ?? "") ?? [];
        if (!its) unread.push({ at: oid, why: `the check "${CHANCE}" does not say which test failed` });
        return JSON.parse(its ?? "[]").map(one => ({ ...one, commit: oid, created_at: tryOf(results, one.by, completedAt)?.created_at }));
      });
    });
    // The record comes after the status, or never. Then the log has the names. Without these one of them may guard something.
    for (const { oid, results } of said) for (const status of results) {
      const { context, state, description } = status, [, count] = new RegExp(`^${ONLY_BY_CHANCE}: (\\d+) `).exec(description ?? "") ?? [], known = () => new Set(all.filter(one => one.commit === oid && one.by === context).map(keyOf)).size;
      // Of several tries nobody knows which of them left a record, so the log of each has to say all.
      const isOne = results.filter(one => one.context === context && one.state === "failure").length === 1;
      if (state !== "failure" || !count || isOne && known() >= Number(count)) continue;
      all.push(...named(status, oid, all).filter(one => one.file));
      const its = new Set(failuresIn(readTests(status, oid) ?? []).map(({ step, project, ...one }) => JSON.stringify(one)));
      if (isOne ? known() < Number(count) || hasNameless(readTests(status, oid) ?? []) : its.size < Number(count) || named(status, oid, all).length > 0) unread.push({ at: oid, why: `"${context}" is red by chance, and nobody can read yet which tests that were. If that stays so for some minutes, the keeper of ${TRUNK} decides with the lead` });
    }
    // Which tests failed for real stands only in the log.
    const reals = said.flatMap(({ oid, results }) => results.flatMap((status) => {
      if (status.state !== "failure" || status.description?.startsWith(ONLY_BY_CHANCE)) return [];
      return named(status, oid, all);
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
    if (commits.length === 0) return [];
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
  /**
   * Of two runs without all names nobody knows the test. It can only be of a step that can hide one in both. That passed here if the step or all did.
   * In a red step it did if one passed that neither of them names, or if the step names all that failed and each of these is known. A test of the
   * page is the same on another line of its file.
   */
  const hasPassedThere = (tests, older, later, isAllGreen) => {
    const logs = [older, later].map(one => readTests(one.status, one.commit)), lines = logs.flatMap(log => log ?? []), nameOf = line => line.replace(/^(\w+|not tried) {2}/, "").replace(/:\d+:\d+(?= › )/, "");
    const known = new Set(lines.map(nameOf)), steps = new Set([...tests, ...lines].map(stepOf));
    if (isAllGreen && steps.size === 0) return true;
    const isInBoth = step => logs.some(log => canHide(log, step)) && logs.every(log => canHide(log, step) || step === "Browser: test:browser" && hidesInSafari(log));
    return [...steps].some((step) => {
      const of = is => tests.filter(line => line.startsWith(`${is}  ${step}  `)), isKnown = line => known.has(nameOf(line)), failed = of("failed");
      return isInBoth(step) && (isAllGreen || isGreen(tests, step) || !of("passed").every(isKnown) || failed.length > 0 && !namelessIn(tests).includes(step) && failed.every(isKnown));
    });
  };
  const ended = new Map(), isAllGreen = one => Boolean(one.description?.startsWith(one.state === "failure" ? ONLY_BY_CHANCE : PASSED_THE_WHOLE));
  /** The later results of the computer that found this one, up to another one. */
  const since = (older, later) => records().is.said.flatMap(({ oid, results }) => results.filter(one => one.context === older.by && isBefore(older.commit, oid) && !(oid === older.commit && one.created_at <= older.created_at)
    && (!later || isBefore(oid, later.commit) && !(oid === later.commit && one.created_at >= later.created_at))).map(status => ({ status, oid })));
  /** Whether a green run says nothing of this test, because this computer had no way to play it. */
  const hasSkipped = ({ status, oid }, one) => one.name !== undefined && isOnly(endsOf(readTests(status, oid), one), "skipped");
  /** How a test ended in a whole run by each line that names it, in which step and on which screen, or nothing if nobody can read that. */
  const linesOf = (status, commit, key) => {
    const { failures, reals } = records().is, tests = readTests(status, commit);
    return tests && Object.entries({ passed: "passed", failed: "failed", skipped: "skipped", "not tried": "skipped" }).flatMap(([said, is]) =>
      failuresIn(tests.filter(line => line.startsWith(`${said}  `)).map(line => line.replace(said, "failed"))).filter(one => key.endsWith(one.name)
        && withKey(one, commit, [...failures, ...reals.filter(other => other.file)]).key === key).map(({ step, project }) => ({ is, step, project })));
  };
  return {
    failures: () => records().is.failures,
    /** Those that failed again when a check tried them, or that no check tries again, and one without a name for a run whose log nobody can read. */
    reals: () => records().is.reals,
    /** What nobody can read of that, each with its commit. */
    unread: () => records().is.unread,
    /**
     * Whether the test passed on the same computer between a real failure and a later one, or can have. The run can be red because of something else. Only between two
     * runs without all names one that nobody can read ends nothing, because three in a row are one break more likely than two.
     */
    isEnded: (older, later) => since(older, later).some((one) => {
      const { status, oid } = one, tests = readTests(status, oid), isGood = isAllGreen(status);
      if (!isGood && status.state !== "failure") return false;
      if (!older.name) return hasPassedThere(tests ?? [], older, later, isGood);
      return isGood ? !hasSkipped(one, older) : endsOf(tests, older).includes("passed");
    }),
    /**
     * Whether all of a later run of the same computer passed, or only failed by chance, and this very test with it, on its screen. What nobody can read is no
     * pass, and a test that is gone has none. Another try at the same commit only shows that a test that really failed passes now and then, because nobody repaired it.
     */
    isOver: older => since(older).some(({ status, oid }) => {
      if (!isAllGreen(status) || oid === older.commit && !older.testless) return false;
      const ends = older.name === undefined ? ["passed"] : endsOf(readTests(status, oid), older);
      return ends.includes("passed") && ends.every(end => ["passed", "gone"].includes(end));
    }),
    /** Whether the log of a real failure without a name still names this test. */
    isNamedIn: ({ commit, status }, one) => isNamed(readTests(status, commit) ?? [], one),
    /** Where it failed by what its issue remembers. */
    earlier: key => issues().is.filter(one => one.about.key === key).flatMap(one => one.about.commits).filter(at => isBefore(start, at) && isBefore(at, ORIGINS)),
    causesOf: (key, failed) => mergedSince(failed.reduce((first, at) => isBefore(at, first) ? at : first)).filter(one => saysCause(one.body, key) && strictYes(one.number).some(text => saysCause(text, key))).map(one => one.commit),
    /**
     * Whether each of these computers, or of those that were red there, had a whole green run with one of the causes in it, in which this test passed on each
     * screen that played it before. A computer that never could play it does not have to, if another one did. A test that is gone passes too, because a strict
     * review read why, and only if it had a line before and no step lacks one now.
     */
    hasPassedSince: (failed, causes, { key, by }) => {
      const { said, failures, reals } = records().is, reds = by.length > 0 ? by : WHOLES.filter(context => statusesOf(failed).some(one => one.context === context && one.state === "failure"));
      const before = WHOLES.map((context) => {
        const held = [...failures, ...reals].filter(one => (one.key ?? keyOf(one)) === key && one.commit === failed && one.by === context).map(({ project }) => ({ is: "failed", project }));
        return { context, lines: [...held, ...said.find(({ oid }) => oid === failed)?.results.filter(one => one.context === context).flatMap(status => linesOf(status, failed, key) ?? []) ?? []] };
      });
      const played = some => [...new Set(some.flatMap(({ lines }) => lines.filter(one => one.is !== "skipped").map(one => one.project)))], file = key.split(" › ")[0], all = played(before);
      const known = all.length > 0 ? all : file.endsWith(".spec.ts") ? screensOf({ file, name: key.slice(file.length + 3) }) : [undefined];
      const linesAt = context => before.find(one => one.context === context).lines;
      // A repeat can fail where no whole run did, or where the red one never played the test.
      return (reds.some(context => played([{ lines: linesAt(context) }]).length > 0) ? reds : WHOLES).every((context) => {
        const lines = linesAt(context), own = played([{ lines }]), asked = own.length > 0 ? own : lines.length > 0 && all.length > 0 ? [] : known;
        return said.some(({ oid, results }) => {
          const last = lastLinux(results, context);
          if (!causes.some(cause => isBefore(cause, oid)) || !last?.description.startsWith(PASSED_THE_WHOLE)) return false;
          const now = linesOf(last, oid, key);
          if (now?.length === 0) return before.some(one => one.lines.length > 0) && !lacksNames(readTests(last, oid));
          return Boolean(now) && asked.every(project => now.some(one => one.project === project && !now.some(other => other.project === project && other.step === one.step && other.is !== "passed")));
        });
      });
    },
    /** When the whole runs ended in which this test failed, or can have failed, at this commit on this computer. Mostly there is only one. */
    triesOf: (one) => {
      const its = records().is.said.find(({ oid }) => oid === one.commit).results.filter(status => status.context === one.by && status.state === "failure");
      // One that does not name all that failed may hide it.
      const mayHaveFailedIn = tests => !tests || hasNameless(tests) && !isNamed(tests, one) || failuresIn(tests).some(other => isSame(other, one));
      return its.filter(status => mayHaveFailedIn(readTests(status, one.commit))).map(status => status.created_at);
    },
    testsOf: readTests,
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
