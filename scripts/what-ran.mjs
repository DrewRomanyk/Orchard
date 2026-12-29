// Reads the output of check.mjs, for merge.mjs and for github/checks.mjs.
import { brief } from "./first-wrong.mjs";
import { AREAS } from "./strict.mjs";

/** What check.mjs calls the check of a branch. */
export const QUICK = "the quick check";
/** The line of check.mjs that counts what it repeated of the tests that a change brings. */
export const REPEATED = /^Repeated: (\d+) of (\d+) new and changed tests/m;
/** What check.mjs says if nothing that has tests reads the files of a change, with the number of steps that it planned, and how one reads it. */
export const saysNoTest = steps => `No test is needed for this change, and each of its ${steps} steps passed.`;
export const NEEDS_NO_TEST = new RegExp(`^${saysNoTest("(\\d+)").replace(".", "\\.")}$`, "m");
/** The line of check.mjs that names the areas of strict.mjs of which it ran every test, however long that took. */
export const GUARDED = /^All that guards (.+) ran\.$/m;
/** The same, from the status of a commit. */
export const coveredBy = ({ state, description }) => state !== "success" ? [] : description.startsWith(PASSED_THE_WHOLE) ? AREAS
  : new RegExp(`^Passed ${QUICK}, all of ([a-z, ]+?)(?:, repeated |:)`).exec(description)?.[1].split(", ") ?? [];
/**
 * Whether the status `Linux` of a pull request says that its own check repeated the tests that it brings. One that did
 * so with only some of them says that before the colon. "only what the changes need" is older than 2026-12-28.
 */
export const hasRepeated = (status) => status?.state === "success" && /^Passed (the quick check|only what the changes need)(, all of [a-z, ]+)?:/.test(status.description);
/** Of `main` only the whole says that it is good. A branch whose head is a commit of it can pass there with less. */
export const PASSED_THE_WHOLE = "Passed the whole";
/** The status of a whole run of `main` on GitHub's computers. It has a name of its own, so that it never replaces what the owner's computer said of the same commit. */
export const AT_GITHUB = "Linux at GitHub";
/** Both that run the whole of `main`. */
export const WHOLES = ["Linux", AT_GITHUB];
/** The step of the tests that only a computer of GitHub plays, because they change the computer of whoever runs them. */
export const ONLY_AT_GITHUB = "Rust: Orchard as a service";
/** The last result among the statuses of a commit, the newest first. Whoever checks it once more takes none away before that has one too. */
export const lastLinux = (statuses, context = "Linux") => statuses.find(one => one.context === context && ["success", "failure"].includes(one.state));
/** How the status of `main` begins if each test that failed passed in all tries. Any other failure is real. */
export const ONLY_BY_CHANCE = "Red by chance only";

/** The check in which a job of GitHub leaves which tests failed in a quick check. */
export const FAILED = "Failed tests";
/**
 * The steps in which more is wrong than names of tests say, those that never ran, for lack of time too, and those that skipped tests without a name. A repeat
 * never runs once something failed, and on-trunk.mjs plays its tests.
 */
export const unnamedIn = (steps, late = []) => [...new Set([...steps.filter(one => one.is === "FAIL" && !one.isNamed || one.is === "not run" && !one.isRepeat || one.isSilent).map(one => one.name), ...late])];
/** What a step of Node or Python skipped, with its reason, because its number alone tells nobody that a computer was too small. */
export const skippedIn = said => [...said.matchAll(/^ *ok \d+ - (.+) # SKIP ?(.*)$|^skipped (.+?): (.+)$/gm)].map(([, test, why, other, its]) => ({ name: test ?? other, why: (why ?? its) || "it gave no reason" }));
/** Whether such a step skipped more than it names. */
export const hidesSkipped = said => count(said).skipped > skippedIn(said).length;
/** Why a test can be left out of a check that counts all the same. on-trunk.mjs and merge.mjs name each of them, because a red check says it nowhere else. */
export const LEFT = { time: "there was no time for it", untried: "not tried on this computer", absent: "not tried, because this computer has no such test", ignored: "Rust ignores it", skipped: "skipped" };
/** Without a character that steers a terminal or turns the direction of a text, which anybody can put into a title. */
export const harmless = text => text.replaceAll(/[\p{C}\p{Zl}\p{Zp}]/gu, one => `\\u{${one.codePointAt(0).toString(16)}}`);
/** What a test says, in a comment and in the terminal of whoever merges. It stays in its line and is nothing but text: no mention, no picture and no link. */
export const quoted = (text, most = 300) => `\`${harmless((text.length > most ? `${text.slice(0, most)}…` : text).replaceAll(/[\s`<>@|]+/g, " ").trim())}\``;
export const nameOf = ({ file, name, project }) => `${quoted(file ? `${file} › ${name}` : name)}${project ? ` (${quoted(project)})` : ""}`;
export const saysLeft = one => `${nameOf(one)}: ${LEFT[one.kind]}${one.why ? `, because it says: ${quoted(one.why, 200)}` : ""}`;
/** What git log has to print for `mergesIn`. */
export const MERGES = "%h%x00%s%x00%b%x01";
/** The merges into `main` that this names, each with its pull request. */
export const mergesIn = text => text.split("\u0001").map(one => one.trim()).filter(Boolean).map((one) => {
  const [sha, subject, body = ""] = one.split("\0"), number = /^Merge pull request #(\d+) /.exec(subject)?.[1];
  return { sha, number, says: number ? `#${number}, ${body.trim().split("\n")[0] || subject}, merged as ${sha}` : `${sha}, ${subject}` };
});

/** The commits of `main`, the newest first, down to the last one that passed the whole, which stands at the end. Nothing if none of these did. */
export function sinceGood(git, statusesOf, at) {
  const some = git("rev-list", "--first-parent", "-n", "50", at).split("\n"), good = some.findIndex(one => lastLinux(statusesOf(one))?.description.startsWith(PASSED_THE_WHOLE));
  return good < 0 ? undefined : some.slice(0, good + 1);
}

/** How check.mjs begins the lines of its tries after a failure. They say nothing that the failure did not. */
export const AGAIN = "Again, ", WHOLE_FILE = "Its whole file in one process: ";

/** The end of an output. */
export const last = (text, lines = 20) => text.trimEnd().split("\n").slice(-lines).join("\n");

/** What the output of `check.mjs --verbose` says. `once` counts the tests that failed and are no failure, see chance.mjs. */
export function read(log) {
  const at = log.lastIndexOf("\nWhat ran: "), judged = at < 0 ? -1 : log.lastIndexOf("\nThe verdict: ", at);
  const [table, leftOut = ""] = at < 0 ? [""] : log.slice(at).split("\nLeft out, so this is not the whole suite:\n");
  const rows = [...table.matchAll(/^(pass   |once   |FAIL   |not run) (.{8,9})  (.+)$/gm)], names = rows.map(([, , , name]) => name);
  const steps = rows.map(([, is, took, name]) => {
    is = is.trim();
    // "Web" also begins the line of "Web: build the page".
    const longer = names.filter(other => other.startsWith(`${name}: `)), isOfOther = at => longer.some(other => log.startsWith(`\n== ${other}: `, at));
    let from = log.indexOf(`\n== ${name}: `);
    while (from >= 0 && isOfOther(from)) from = log.indexOf(`\n== ${name}: `, from + 1);
    // One that failed once had failed when its output ended.
    const said = from < 0 ? "" : log.slice(from + 1, log.indexOf(`\n${is === "once" ? "FAIL" : is} ${took}  ${name}\n`, from));
    return { is, name, took: took.trim(), said, ...count(said) };
  });
  const sum = (what, some = steps) => some.reduce((all, one) => all + one[what], 0);
  const [, ran, took] = /^\nWhat ran: (.+), ([\d.]+) s:$/m.exec(table) ?? [];
  return { steps, ran, minutes: Math.max(1, Math.round((took ?? 0) / 60)), passed: sum("passed"), failed: sum("failed", steps.filter(one => one.is !== "once")), once: sum("failed", steps.filter(one => one.is === "once")), verdict: judged < 0 ? "" : log.slice(judged + 1, at).trimEnd(), skipped: sum("skipped"), leftOut: leftOut.trimEnd() };
}

/** The steps that had failed when an output ended, also if the check was cut before its table, and the first test that it named, with its step. */
export function failedSoFar(log) {
  const steps = [...log.matchAll(/^(FAIL|once) (.{8,9}) {2}(\S.*)$/gm)].filter(([, , , name]) => ![AGAIN, WHOLE_FILE].some(one => name.startsWith(one))).map(([line, , , name]) => {
    const from = log.indexOf(`\n== ${name}: `), to = log.indexOf(`\n${line}\n`, from);
    return { name, said: from < 0 || to < 0 ? "" : log.slice(from + 1, to) };
  }).filter((one, at, all) => all.findIndex(other => other.name === one.name) === at);
  const [, step, test] = /^So far: (.+) failed, first with (.+)\. The rest still runs\.$/m.exec(log) ?? [];
  return { steps, first: test && { step, test } };
}

/** How each kind of output names its tests: rust-tests.mjs, Playwright, node, and what ORCHARD_NAME_TESTS asks of the others. */
const NAMED = [
  /^(?:test .+ \.\.\. (?<bad>FAILED)\n)?---- (?<name>\S+ \S+) (?:stdout|(?<out>ignored)) ----$/gm,
  /^ +(?:✓|(?<out>-)|(?<bad>✘)) +\d+ (?<name>\[\w+\] › .+?)(?: \([\d.]+(?:ms|s|m)\))?$/gm,
  /^ *(?<bad>not )?ok \d+ - (?<name>.+?)(?<out> # SKIP.*)?$(?!\n *---\n *duration_ms: .*\n *type: 'suite')/gm,
  /^(?:passed|(?<out>skipped)|(?<bad>FAIL:)) (?!\d+$)(?<name>.+?)(?:(?<=\)): .*)?$/gm,
];
/**
 * Every test of a whole run in a line of its own, with how it ended, so that somebody can compare two runs by name. A step that
 * does not name as many as it counted says so, because a test that is missing here would look like one that did not run.
 */
export function testsIn(log) {
  return read(log).steps.flatMap(({ is, name, said, passed, failed, skipped }) => {
    const step = name.replace(/, \d+ of \d+$/, ""), all = passed + failed + skipped, kind = NAMED.find(one => said.search(one) >= 0);
    // A test of Rust that found no way to try passes, and only says so. The other run may really have tried.
    const lacks = ({ index }) => kind === NAMED[0] && /Not tried: /.test(said.slice(index).split(/^---- \S+ \S+ (?:stdout|ignored) ----$/m)[1]);
    const its = all === 0 || !kind ? [] : [...said.matchAll(kind)].map(one => `${one.groups.bad ? "failed" : one.groups.out ? "skipped" : lacks(one) ? "not tried" : "passed"}  ${step}  ${one.groups.name}`);
    return [...its, ...(all === 0 ? [`${is}  ${step}`] : its.length === all ? [] : [`${its.length} of ${all} named  ${step}`])];
  }).toSorted();
}
/** The lines that stand in the first list more often than in the second. A name that ran twice here and once there shows. */
export function onlyIn(one, other) {
  const left = Map.groupBy(other, line => line);
  return one.filter(line => !left.get(line)?.pop());
}
/** How the log of a job begins each of these lines. */
export const TEST = "Test: ";

/** The tests in the output of cargo, node, playwright and unittest. */
export function count(said) {
  const sum = (...patterns) => patterns.flatMap(pattern => [...said.matchAll(pattern)]).reduce((all, [, number]) => all + Number(number), 0);
  const failed = sum(/^test result: .*; (\d+) failed;/gm, /^(?:# )?fail (\d+)$/gm, /^ +(\d+) failed$/gm);
  const skipped = sum(/^test result: .*; (\d+) ignored;/gm, /^(?:# )?skipped (\d+)$/gm, /^ +(\d+) skipped$/gm);
  const passed = sum(/^test result: \w+\. (\d+) passed;/gm, /^(?:# )?pass (\d+)$/gm, /^ +(\d+) passed \(/gm);
  const python = {
    ran: sum(/^Ran (\d+) tests? in /gm),
    failed: sum(/^FAILED \(.*\bfailures=(\d+)/gm, /^FAILED \(.*\berrors=(\d+)/gm),
    skipped: sum(/^(?:OK|FAILED) \(.*\bskipped=(\d+)/gm),
  };
  // It counts a skipped part of a test too, so this can be too few and never too many.
  const ran = Math.max(0, python.ran - python.failed - python.skipped);
  return { passed: passed + ran, failed: failed + python.failed, skipped: skipped + python.skipped };
}

/** The names at the end of rust-tests.mjs, each with the program that it belongs to. */
const failedInRust = (said) => /^The longest: .*\n\nfailures:\n((?: {4}\S.*\n)+)/m.exec(said)?.[1].trim().split(/\n +/) ?? [];

/** The same of node, which writes TAP where nobody watches, each with what it said. A group of tests is none itself. */
const failedInNode = (said) => [...said.matchAll(/^( *)not ok \d+ - (.+)\n\1 {2}---\n((?:\1 {2}.*\n)*?)\1 {2}\.\.\.$/gm)].filter(([, , , its]) => !/^ *type: 'suite'$/m.test(its)).map(([all, , name]) => ({ name: name.replaceAll(/\\([#\\])/g, "$1"), said: all }));
/** What says nothing about why, and the places inside of node itself. */
const QUIET_IN_NODE = /^ *(---|\.\.\.|(duration_ms|type|failureType|code|name|operator): .*|stack: \|-|.*\(?node:(internal\/|async_hooks).*|new Promise \(<anonymous>\)|Array\.map \(<anonymous>\))$/;

/** The names of the tests that failed, in the words of rust-tests.mjs, cargo, node, playwright and unittest. */
export function failedTests(said) {
  const rust = failedInRust(said), early = [...said.matchAll(/^Failed just now: (.+)$/gm)].map(([, name]) => name);
  // Whoever killed rust-tests.mjs has no list at its end.
  return rust.length > 0 ? rust : early.length > 0 ? early : [...failedInNode(said).map(one => one.name), ...new Set([
    /^test (.+) \.\.\. FAILED$/gm, /^\s*✖ (?!failing tests)(.+?) \([\d.]+ms\)$/gm, /^ +\d+\) (\[.+?\] › .+?)[ ─]*$/gm, /^(?:FAIL|ERROR): (.+)$/gm,
  ].flatMap(pattern => [...said.replaceAll(/\x1b\[[\d;]*m/g, "").matchAll(pattern)].map(([, name]) => name)))];
}

/** The same without those that only still ran when a signal stopped rust-tests.mjs. */
export function failedByThemselves(said) {
  const cut = /^SIG\w+ stopped this\. .*\n((?: {4}\S.*\n)+)/m.exec(`${said}\n`)?.[1].trim().split(/\n +/) ?? [];
  return failedTests(said).filter(name => !cut.some(one => one === name || one.endsWith(` ${name}`)));
}

/** What one test of Rust said, by the name of its program and its own. */
export function saidBy(said, name) {
  const from = said.indexOf(`---- ${name} stdout ----\n`);
  return from < 0 ? "" : said.slice(from).split(/\n(?=---- \S+ \S+ stdout ----$| {5}Running |The longest: )/m)[0];
}

/** Without what passed: with --verbose rust-tests.mjs shows that too, and a test can panic on purpose and pass. */
export function ofFailed(said) {
  const parts = failedInRust(said).map(name => saidBy(said, name)).filter(Boolean);
  if (parts.length > 0) return parts.join("\n\n");
  const inNode = failedInNode(said).map(one => one.said);
  // Of a file that ended by itself only its whole output says why.
  return inNode.length === 0 || inNode.some(one => /^ *exitCode: /m.test(one)) ? said : inNode.map(one => one.split("\n").filter(line => !QUIET_IN_NODE.test(line)).join("\n")).join("\n\n");
}

/** What somebody reads of a step that failed: `line` first, then the names of its tests and a part of what these said. */
export function whyFailed(said) {
  const tests = failedTests(said), { line, text } = brief(ofFailed(said), 30);
  return { line, tests, text: [...tests.slice(0, 10).map(one => `failed: ${one}`), ...(tests.length > 10 ? [`and ${tests.length - 10} more`] : []), ...(tests.length > 0 ? [""] : []), text.length > 4000 ? `${text.slice(0, 4000)}…` : text].join("\n") };
}

/** What check.mjs wrote down, hidden at the end of a comment, a check or an issue. No name of a test may end that early. */
export const hidden = (what, kind = "result") => `<!-- ${kind} ${JSON.stringify(what).replaceAll(">", "\\u003e")} -->`;
/** Only the last thing there, because what a test says stands above it and could look the same. */
export const HIDDEN = (kind = "result") => new RegExp(`\\n\\n<!-- ${kind} ([^\\n>]*) -->\\s*$`);
