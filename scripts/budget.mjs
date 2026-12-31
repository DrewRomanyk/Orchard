// What of a quick check fits into ten minutes. check.mjs asks shortly before a step with tests begins, because only then
// it is known how long Cargo built. Each computer keeps how long each test took there: rust-tests.mjs those of Rust, and
// `quick.json` beside that file the others. docs/decisions/005-join.md has the reasons.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

/** Seconds from the start of check.mjs. The rest of ten minutes is for the packages before it and the result after it. */
export const GOAL = 570;
/** Tests get so many seconds at least, however long Cargo built. That can take longer than ten minutes, and the result says where they went. */
export const LEAST = 240;

/** What is left at this second for tests, if Cargo had built them at that one. */
export const secondsLeft = (now, built) => Math.max(GOAL - now, built === undefined ? -Infinity : LEAST - (now - built));

/** What fits first: a test that the change itself touched, those nearest to it, the few that always run, and the other guards. */
export const CHANGED = 0, NEAREST = 1, ALWAYS = 2, GUARD = 3;

/** Seconds for a test that nobody has timed here yet, for a whole step, and for the Host that a step has to build first. They are what Athena took on 2026-12-28. */
export const UNTIMED = { rust: 3, browser: 1.5, host: 9, step: 45, build: 190 };

/** Which of these fit into so many seconds: by rank, and in their order within one. A smaller one behind can fit where a larger one did not. Those that `always` names fit anyway, and the others get what they leave. */
export function fitting(some, seconds, always = () => false) {
  const fits = new Set();
  for (const one of some.toSorted((a, b) => a.rank - b.rank)) {
    if (one.seconds > seconds && !always(one)) continue;
    seconds -= one.seconds;
    fits.add(one);
  }
  return fits;
}

const read = (name) => {
  try {
    return JSON.parse(readFileSync(join(homedir(), ".cache/orchard", name), "utf8")) ?? {};
  } catch {
    return {};
  }
};
/** By the name of a program, a space and that of a test. */
export const timesOfRust = () => read("rust-tests.json");
/** `pages` has the page tests by `keyOfPage`, and `steps` what a step needs beside its tests, or all of it. */
export const timesOfPages = () => ({ pages: {}, steps: {}, ...read("quick.json") });

/** Adds to them what a step took. Half of it is what was known before, because a busy computer is slower. */
export function keepTimes({ pages = {}, steps = {} }) {
  const before = timesOfPages(), file = join(homedir(), ".cache/orchard/quick.json"), written = `${file}.${process.pid}`;
  const mix = (old, now) => ({ ...old, ...Object.fromEntries(Object.entries(now).map(([name, took]) => [name, Number((old[name] === undefined ? took : (old[name] + took) / 2).toFixed(2))])) });
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(written, JSON.stringify({ pages: mix(before.pages, pages), steps: mix(before.steps, steps) }));
    renameSync(written, file);
  } catch (error) {
    console.error(`How long the page tests took could not be kept for the next time: ${error.message}`);
  }
}

/**
 * What the tests of these programs cost that somebody wants, by rank. `wants` has in `what` the file of a program, maybe
 * with a test or a module, as `rust-tests.mjs --only` takes it. Nobody can know here of one that this computer never ran,
 * so of those only what the change names counts.
 */
export function costsOfRust(wants, programs, times = timesOfRust()) {
  const sources = new Map(programs.map(({ target, source }) => [target, source])), known = new Set();
  const costs = Object.entries(times).flatMap(([test, seconds]) => {
    const [target, name] = test.split(" "), source = sources.get(target), whole = `${source} ${name}`;
    known.add(whole);
    const found = wants.find(({ what }) => what === source || what === whole || what.endsWith("*") && whole.startsWith(what.slice(0, -1)));
    return found ? [{ rank: found.rank, seconds }] : [];
  });
  return [...costs, ...wants.filter(({ what, rank }) => rank === CHANGED && what.includes(" ") && !what.endsWith("*") && !known.has(what)).map(({ rank }) => ({ rank, seconds: UNTIMED.rust }))];
}

/** The names of these programs, those that take the least first, so that as many as possible fit. */
export function shortestFirst(names, times = timesOfRust()) {
  const all = Map.groupBy(Object.entries(times), ([test]) => test.split(" ")[0]);
  const took = name => all.get(name)?.reduce((sum, [, seconds]) => sum + seconds, 0) ?? 0;
  return names.toSorted((a, b) => took(a) - took(b));
}

export const keyOfPage = ({ file, titles, project }) => `[${project}] ${file} › ${titles.join(" › ")}`;

/**
 * Whether a file can want all of its tests in one worker of Playwright, one after the other. Some look for what the one before left behind, so
 * apart from it they pass and prove nothing. The report of Playwright does not say that, and there are many ways to write it. So only what
 * surely sets nothing but a time says no, and every other word about it says yes, also in a comment. `shared` is the text of what all files use.
 */
export const staysInOneWorker = (text, shared = "") => /\b(?:configure|serial|fullyParallel)\b/.test(`${text}\n${shared}`.replace(/\btest\.describe\.configure\(\{ timeout: [\d_]+ \}\)|\bfullyParallel: true\b/g, ""));

/** Each test in a report of Playwright, once for each screen, or in what `--list` says. `seconds` is there if it ran. */
export function testsInReport(root, report) {
  const found = [];
  const look = (suite, above) => {
    for (const { title, file, line, tests = [] } of suite.specs ?? []) {
      for (const { projectName: project, status, expectedStatus, results } of tests) {
        const skipped = status === "skipped" && expectedStatus === "skipped" && results?.length > 0 && results.every(one => one.status === "skipped");
        found.push({ file: relative(root, resolve(report.config.rootDir, file)), line, titles: [...above, title], project,
          ...(skipped && { skipped }),
          ...(status === "expected" && results.length > 0 && { seconds: results.reduce((sum, one) => sum + one.duration, 0) / 1000 }) });
      }
    }
    for (const inner of suite.suites ?? []) look(inner, [...above, inner.title]);
  };
  for (const suite of report.suites) look(suite, []);
  return found;
}

/** The page tests in these files of a folder of web/tests, or in all of it. */
export function listPages(root, folder, files) {
  const said = execFileSync("pnpm", ["--dir", "web", "exec", "playwright", "test", ...files, ...(folder === "browser" ? [] : ["--config", `playwright.${folder}.config.ts`]), "--list", "--reporter", "json"],
    { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
  return testsInReport(root, JSON.parse(said));
}
/** How `--test-list` of Playwright wants to read them. Its files stand below the folder of the tests. */
export const testList = some => some.map(({ file, titles, project }) => `[${project}] › ${file.split("/").slice(3).join("/")} › ${titles.join(" › ")}\n`).join("");
