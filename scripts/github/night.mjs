// Looks for tests that fail only now and then: each night GitHub plays all of `main` at one commit about 20 times, half of them slowed
// down. IT IS NO CHECK. It writes issues and nothing else, and nothing that decides a merge reads those.
//
//   node scripts/github/night.mjs plan                       which jobs there are, for .github/workflows/night.yml
//   node scripts/github/night.mjs play <part> <how> <nth>    several rounds of one part of a whole run, `how` is "normal" or "slowed"
//   node scripts/github/night.mjs tell                       counts, and opens or renews one issue for each test that failed
//
// `play` runs tests, so it gets no right at all, and `tell` runs none. docs/decisions/005-join.md has the reasons.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join as path } from "node:path";
import { fileURLToPath } from "node:url";
import { keyOf, MAY_BE_CHANCE } from "../chance.mjs";
import { readPart } from "../divide.mjs";
import { HIDDEN, hidden, ofFailed } from "../what-ran.mjs";
import { env as usual, partsOf } from "./parts.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
export const HOWS = ["normal", "slowed"];
/** Of each part `EACH` jobs play `ROUNDS` rounds in both ways, so all of `main` 20 times. A job that is cut loses only its last round. */
export const EACH = 1, ROUNDS = 2;
/** How many times slower a page is in a slowed round, see web/tests/slowed.ts. */
export const SLOWER = 6;
/** Without a new issue for more tests than this in one night: then something bigger is wrong, and everybody can read them. */
export const MOST_NEW = 20;

/** The jobs of a night. What builds or reads only the code fails always or never. */
export function jobsOf(plan) {
  const { behind, alone } = partsOf(plan), parts = [...behind, ...alone].filter(one => /^(rust:1|pages:1|small)/.test(one));
  // Those of one way beside those of the other, so that a night that is cut has some of both.
  return Array.from({ length: EACH }, (_, at) => parts.flatMap(part => HOWS.map(how => ({ part, how, nth: at + 1 })))).flat();
}

/** What a round gets beside what every part gets. Only here does anything ask for slow tests. */
export const slowly = how => how === "slowed" ? { RUST_TEST_THREADS: "6", ORCHARD_SLOWED: String(SLOWER) } : {};
/** These play no more tests at once if somebody asks, so programs that only count keep the processors busy beside them. */
const isBusyBeside = ({ kind }) => !["rust", "pages"].includes(kind);

/** What a round found, from what check.mjs told of it. `why` says that it counts for nothing. */
export function roundOf(told, commit) {
  if (!told) return { why: "it ended without a word" };
  if (told.commit !== commit) return { why: `it played ${told.commit?.slice(0, 7)}` };
  if (told.isStopped) return { why: "it was stopped" };
  const failures = [
    ...(told.failures ?? []).map(({ file, name, project, said }) => ({ key: keyOf({ file, name }), file, project, said })),
    // Of a script or a plugin only the step and the names are known.
    ...(told.unnamed ?? []).flatMap(({ name: step, tests }) => (tests.length > 0 ? tests : [""]).map(name => ({ key: name ? `${step} › ${name}` : step, said: ofFailed(told.steps.find(one => step.startsWith(one.name))?.said ?? "") }))),
  ];
  return { failures: failures.map(one => ({ ...one, said: one.said?.slice(0, 20_000) })) };
}

/**
 * What all rounds say together: each test that failed, with how many rounds of its part failed of how many, in each way. `problems` has
 * what is wrong with the search itself.
 */
export function summed(jobs, told, commit) {
  const problems = [], tests = new Map(), rounds = {};
  for (const { part, how, nth } of jobs) {
    const its = told.find(one => one.part === part && one.how === how && one.nth === nth), good = its?.commit === commit ? its.rounds.filter(one => !one.why) : [];
    if (good.length < ROUNDS) problems.push(`${part}, ${how}: only ${good.length} of ${ROUNDS} rounds have a result${[...new Set(its?.rounds.filter(one => one.why).map(one => `, because ${one.why}`))].join("")}.`);
    (rounds[part] ??= { normal: 0, slowed: 0 })[how] += good.length;
    for (const round of good) for (const [key, all] of Map.groupBy(round.failures, one => one.key)) {
      const test = tests.get(key) ?? tests.set(key, { key, file: all[0].file, part, normal: 0, slowed: 0, said: {} }).get(key);
      test[how]++;
      test.said[how] ??= `${all[0].project ? `(${all[0].project}) ` : ""}${all[0].said ?? ""}`;
    }
  }
  return { problems, tests: [...tests.values()].map(one => ({ ...one, of: rounds[one.part] })).toSorted((a, b) => b.normal - a.normal || b.slowed - a.slowed || (a.key < b.key ? -1 : 1)) };
}

/** By the list of what may fail by chance. Every other test guards something, also one that nobody has looked at. */
export const isGuarding = file => !MAY_BE_CHANCE.includes(file);

const SAID = 3000;
/** What everybody may read: no colors, no folder of a person, nothing that opens a door, and no more than somebody reads. */
export function publicly(text, most = SAID) {
  const clean = text.replaceAll(/\x1b\[[\d;?]*[A-Za-z]/g, "").replaceAll("\r\n", "\n").replaceAll(/[^\P{C}\n\t]/gu, "")
    .replaceAll(/\/(?:home|Users)\/[^/\s"'`:;,)]+/g, "~").replaceAll(/[A-Za-z]:\\+Users\\+[^\\\s"']+/g, "~").replaceAll(/\/root(?=\/)/g, "~")
    .replaceAll(/\b(?:gh[a-z]_|github_pat_|sk-|xox[a-z]-|AKIA|eyJ)[\w.-]{8,}/g, "…").replaceAll(/\b(Bearer|Basic|token)( +|: *)[\w.~+/=-]{8,}/gi, "$1$2…")
    .replaceAll(/([?&#](?:code|token|key|secret)=)[^\s&"'`)]+/gi, "$1…").replaceAll(/(:\/\/)[^\s/@:]+:[^\s/@]+@/g, "$1…@");
  return clean.length <= most ? clean : `${clean.slice(0, most / 3)}\n… ${clean.length - most} letters are left out here …\n${clean.slice(-most * 2 / 3)}`;
}
/** Nobody but GitHub ends a block, and it calls nobody by a name in it. */
const block = text => `~~~~~~~~\n${text.replaceAll("~~~~~~~~", "~~~~~~~").trim() || "It said nothing."}\n~~~~~~~~`;

export const LABEL = "night-trial", GUARDS = "night-trial-red";
/** The issue about the search itself. */
const ITSELF = "the search itself";
const ISSUES = "repos/{owner}/{repo}/issues", LAST = 14;
const isRed = one => one.normal > 0 && isGuarding(one.file);
const titleOf = key => key === ITSELF ? "The search for rare failures at night has a problem" : `A trial of the search, ignore this: fails at night: ${publicly(key, 10_000).replaceAll("\n", " ")}`;
const cut = (text, most) => text.length <= most ? text : `${text.slice(0, most - 1)}…`;

/** The whole text of an issue. `about` stands at its end for the next night. */
function textOf(about, test) {
  const nights = about.nights.map(({ at, commit, normal, slowed, of }) => `| ${at.slice(0, 10)} | ${commit.slice(0, 9)} | ${normal} of ${of.normal} | ${slowed} of ${of.slowed} |`);
  return [
    ...(isRed(test) ? ["**This test guards something, and it failed at normal speed.** The keeper of `main` decides what follows, by the rules of today. No script reads this."] : []),
    `The search at night played all of \`main\` many times, and this test failed in some of the rounds. In a slowed round more tests run at once and a page is ${SLOWER} times slower. That proves nothing about Orchard: the cause can be the test or the product.`,
    ["| Night (UTC) | Commit | Failed at normal speed | Failed slowed down |", "|---|---|---|---|", ...nights].join("\n"),
    "**Who takes care of it:** the keeper of `main`, until somebody else says in a comment that they do.",
    "- Find the cause and repair it. A longer limit of time, a skipped test or a place on the list of what may fail by chance is no repair.\n- The search writes this text anew each time. So whatever you find belongs into a comment.",
    ...HOWS.filter(how => test.said[how] !== undefined).map(how => `What it said last, ${how === "normal" ? "at normal speed" : "slowed down"}:\n\n${block(publicly(test.said[how]))}`),
  ].join("\n\n") + `\n\n${hidden(about, LABEL)}`;
}

/** All issues of the search, also closed ones. */
export function readIssues(gh) {
  return gh(["api", `${ISSUES}?labels=${LABEL}&state=all&per_page=100`, "--paginate", "--jq", ".[]"]).split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(one => !one.pull_request).flatMap(({ number, html_url: url, state, body, labels }) => {
    try {
      const about = JSON.parse(HIDDEN(LABEL).exec((body ?? "").replaceAll("\r\n", "\n"))[1]);
      return [{ number, url, isOpen: state === "open", about, labels: labels.map(one => one.name) }];
    } catch {
      // Somebody took its end away, so the test gets a new one.
      return [];
    }
  });
}

/**
 * Opens or renews the issue of each test that failed, and the one about the search itself. The same run again changes nothing more.
 * `gh` calls GitHub's program with these arguments and this input, and gives back what it said.
 */
export function putDown(gh, { commit, at, tests, problems }) {
  const issues = readIssues(gh), kept = [], send = (args, what) => JSON.parse(gh(["api", ...args, "--input", "-"], JSON.stringify(what)));
  const write = (key, night, textFor, labels) => {
    const there = issues.filter(one => one.about.key === key).toSorted((a, b) => b.isOpen - a.isOpen || a.number - b.number)[0];
    const about = { key, nights: [night, ...(there?.about.nights ?? []).filter(one => one.at !== at)].slice(0, LAST) };
    const what = { title: cut(titleOf(key), 250), body: textFor(about) };
    const { number, html_url: url } = there ? send([`${ISSUES}/${there.number}`, "-X", "PATCH"], { body: what.body, state: "open", labels: [...new Set([...there.labels, ...labels])] })
      : send([ISSUES], { ...what, labels });
    kept.push({ key, number, url });
  };
  const isKnown = ({ key }) => issues.some(one => one.about.key === key), fresh = tests.filter(one => !isKnown(one)), left = fresh.slice(MOST_NEW);
  for (const test of tests.filter(one => !left.includes(one))) {
    const { key, normal, slowed, of } = test;
    write(key, { at, commit, normal, slowed, of }, about => textOf(about, test), [LABEL, ...(isRed(test) ? [GUARDS] : [])]);
  }
  const wrong = [...problems, ...(left.length > 0 ? [`${fresh.length} tests failed that have no issue yet, and only ${MOST_NEW} got one. Something bigger may be wrong. The others:\n${left.map(one => `  - \`${publicly(one.key, 300).replaceAll("`", "'")}\`: ${one.normal} of ${one.of.normal} at normal speed, ${one.slowed} of ${one.of.slowed} slowed down`).join("\n")}`] : [])];
  if (wrong.length > 0) {
    write(ITSELF, { at, commit }, about => [
      "The search for rare failures at night did not do all that it should. That says nothing about a test.",
      `**${at.slice(0, 10)} (UTC), at ${commit}:**\n\n${wrong.map(one => `- ${one}`).join("\n")}`,
      "**Who takes care of it:** the keeper of `main`, until somebody else says in a comment that they do. The search writes this text anew each time.",
    ].join("\n\n") + `\n\n${hidden(about, LABEL)}`, [LABEL]);
  }
  return kept;
}

/** GitHub starts a schedule late, or not at all. `before` is when the search began the last time, if it ever did. */
export function missed(before, now) {
  if (!before) return [];
  const nights = Math.round((Date.parse(now) - Date.parse(before)) / 86_400_000) - 1;
  return nights > 0 ? [`No search began in ${nights === 1 ? "the night" : `${nights} nights`} before this one. The last one began at ${before.slice(0, 16).replace("T", " ")} UTC. GitHub may leave a schedule out.`] : [];
}

const { SHA: commit, RUNNER_TEMP: temporary = "", GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: run } = process.env;
const FOLDER = path(temporary, "told"), PLAN = path(FOLDER, "plan.json");
const read = file => JSON.parse(readFileSync(file, "utf8"));
const ask = (args, input) => execFileSync("gh", args, { cwd: root, encoding: "utf8", input, timeout: 60_000, maxBuffer: 1 << 28 });
const check = (env, ...more) => new Promise((done, failed) => {
  const child = spawn(process.execPath, ["scripts/check.mjs", "--browser", ...more], { cwd: root, env: { ...usual, ...env }, stdio: "inherit" });
  child.on("error", failed).on("close", code => done(code ?? 1));
});

async function plan() {
  const { visibility, fork } = JSON.parse(ask(["api", `repos/${repository}`]));
  // GitHub takes money for the computers of a private repository.
  if (visibility !== "public" || fork) throw new Error("The search runs only in a public repository that is no fork.");
  mkdirSync(FOLDER, { recursive: true });
  if (await check({}, "--plan", PLAN) !== 0) throw new Error("Nobody could plan this night.");
  const jobs = jobsOf(read(PLAN));
  writeFileSync(PLAN, JSON.stringify({ commit, jobs }));
  appendFileSync(process.env.GITHUB_OUTPUT, `jobs=${JSON.stringify(jobs)}\n`);
  console.log(`${jobs.length} jobs with ${ROUNDS} rounds each:\n${jobs.map(one => `  ${one.part}, ${one.how}, ${one.nth}`).join("\n")}`);
}

async function play(part, how, nth) {
  if (!HOWS.includes(how)) throw new Error(`A round is ${HOWS.join(" or ")}.`);
  mkdirSync(FOLDER, { recursive: true });
  const rounds = [], one = path(temporary, "round.json"), kind = readPart(part);
  const busy = how === "slowed" && isBusyBeside(kind) ? Array.from({ length: availableParallelism() }, () => spawn(process.execPath, ["-e", "for (;;);"], { stdio: "ignore" })) : [];
  // What a test says could look like an order to the runner. Until it hears this word, it takes none.
  const word = crypto.randomUUID();
  console.log(`::stop-commands::${word}`);
  try {
    while (rounds.length < ROUNDS) {
      rmSync(one, { force: true });
      console.log(`\n== Round ${rounds.length + 1} of ${ROUNDS}, ${how}`);
      await check(slowly(how), "--once", "--part", part, "--tell", one);
      rounds.push(roundOf(existsSync(one) ? read(one) : undefined, commit));
      // After each, because the job can be cut.
      writeFileSync(path(FOLDER, `${part.replaceAll(/\W/g, "-")}-${how}-${nth}.json`), JSON.stringify({ commit, part, how, nth: Number(nth), rounds }));
    }
  } finally {
    for (const child of busy) child.kill("SIGKILL");
    console.log(`\n::${word}::`);
  }
  console.log(rounds.map((round, at) => `Round ${at + 1}: ${round.why ?? `${round.failures.length} failed`}`).join("\n"));
  // Its mark says whether it searched, and not what it found.
  if (rounds.every(round => round.why)) process.exitCode = 1;
}

function tell() {
  const files = existsSync(FOLDER) ? readdirSync(FOLDER).filter(one => one !== "plan.json") : [], jobs = existsSync(PLAN) ? read(PLAN).jobs : [];
  const its = JSON.parse(ask(["api", `repos/${repository}/actions/runs/${run}`])), at = its.created_at;
  const { workflow_runs: runs } = JSON.parse(ask(["api", `repos/${repository}/actions/workflows/${its.workflow_id}/runs?branch=o/trial-259&per_page=5`]));
  const { tests, problems } = summed(jobs, files.map(one => read(path(FOLDER, one))), commit), before = runs.map(one => one.created_at).filter(one => one < at).toSorted().at(-1);
  if (jobs.length === 0) problems.push("Nobody planned this night, so nothing was played.");
  const kept = putDown(ask, { commit, at, tests, problems: [...missed(before, at), ...problems] });
  const says = `${tests.length} tests failed at least once at ${commit}.\n\n${kept.map(({ key, number }) => `- #${number} ${publicly(key, 300)}`).join("\n")}\n`;
  console.log(says);
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, says);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [what, ...given] = process.argv.slice(2), command = { plan, play, tell }[what];
  if (!command) throw new Error("Usage: node scripts/github/night.mjs plan | play <part> <normal or slowed> <nth> | tell");
  await command(...given);
}
