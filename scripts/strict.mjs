// Which changes get a strict review and every test of their area before they merge: those of the data, of who may do what,
// and of what starts an agent, its room and the plugins. docs/decisions/005-join.md says why.
//
// The table names only the files that hold the rules themselves, and of a few the functions that do. It can only be widened, never narrowed: a line `Strict: rights` in the
// text of a pull request or in a review adds an area, and nothing takes one away. In crates/ a file that stands in neither
// list counts as all of them.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AREA_OF, guardsIn, hasTests, whatGuards } from "./guards.mjs";
import { EVERY_AREA, GUARDS, GUARDS_OF_PAGE } from "./quick.mjs";
import { TEST as HAS_TEST } from "./rust-files.mjs";

export const AREAS = ["data", "rights", "start"];
/** Of quick.mjs, what guards an area. Of the slow ones each has those that found something of it. */
const ITS = {
  data: { groups: ["data"], slow: ["seven-steps", "wait-for-others"], host: [] },
  rights: { groups: ["rights", "outside"], slow: ["let-a-bot-merge", "open-as-an-artifact", "seven-steps", "what-is-told"], host: ["proof", "stranger"] },
  start: { groups: ["start", "room", "plugins", "accounts"], slow: ["build-on-others", "seven-steps", "wait-for-others"], host: ["one-tap", "tries"] },
};
/** The programs of Rust tests that guard these areas, the slow ones too. */
export const guardsOfAreas = areas => [...new Set(areas.flatMap(one => [...EVERY_AREA, ...ITS[one].groups.flatMap(group => GUARDS[group]), ...ITS[one].slow]))].sort();

/** The same against a real Host. */
export const hostTestsOfAreas = areas => areas.flatMap(one => ITS[one].host).map(name => `web/tests/host/${name}.spec.ts`);

const core = names => new RegExp(`^crates/core/src/(${names})(\\.rs|/)`), store = names => new RegExp(`^crates/store/src/(${names})(\\.rs$|/)`), host = names => new RegExp(`^crates/host/src/(${names})(\\.rs|/)`);
/** What decides that a change may merge, or says that it passed: all scripts but those that only help somebody, and the test that holds the table together. */
const SCRIPTS = /^\.github\/|^scripts\/(strict\.test\.mjs$|(?!(callers|first-wrong|near|tidy)\.mjs$|(light|measure\.py|try-linux-sandbox\.sh)$|.*\.test\.mjs$))/;
const COMMANDS = /^web\/src\/(ui\/use|api\/host)\.ts$/, ANSWERS = /^web\/src\/screens\/answer\.ts$/;
const KIND_CASES = /^kinds\/[^/]+\/(cases\/|stand-in\.)/;
const PACK = /^packs\/[^/]+\/(pack|workflows\/[^/]+\/workflow)\.json$/;
/** A crate chooses which tests run. The Host reads commands and checks their request IDs here. Helpers can change every test that shares them. */
const ALL_THREE = [
  /^crates\/[^/]+\/Cargo\.toml$/, /^crates\/host\/src\/types(\/(artifacts|rollouts))?\.rs$/,
  /^web\/(tests\/(?!.*\.(spec|test)\.tsx?$)|mock\/).+\.[cm]?[jt]sx?$/,
  /^crates\/[^/]+\/tests\/(common\/|samples\/|[^/]+\.mjs$)/, /^journeys\/from-\d+\.sql$/,
  /^journeys\/(cuts|desk|github|lasting|older_store|opening|outside|places|sending|shop|switch|taps)\.rs$/, /^journeys\/.+\//,
];
const DECIDES = [
  ["data", KIND_CASES, COMMANDS, /^crates\/store\/src\/(schema|host)\.sql$/, store("archives|copy|drops|lib|rebuild"), host("data|orchard/(before_upgrade|go_back|unsaved)")],
  ["rights", KIND_CASES, COMMANDS, ANSWERS, PACK, core("accept|artifact|comment|delivery|document|effective|initiative|limit|loose_words|may_create|own_work|phase|question|request|review|rollout|stack|touched"),
    store(["action_rules|archives|artifact_actions|artifact_links|artifact_moments|artifacts|board|checks|commands|contained|drafts|events|home|host|identities|initiatives|interrupts|kinds|lead_accepts|lead_marks|left_out|limits|optional|overrides|own_words",
      "projects|proposals|read|readers|requests|requests_outside|results|reviews|rollouts|sendings|sessions|talk|tasks|threads|who_accepts|wishes|words"].join("|")),
    host("bridge|crowd|door|evidence_file|feed|files|guard|lib|link|main|own_parts|owner|panel|proof|reader|room_tools|run_file|schema|secret|server|tools|turns"),
    host(`orchard/(${["accepts|acting|agents_outside|artifacts|brief|bundles|downloads|drafts|evidence|fits|follow|found|incoming|interrupts|kinds|kinds_copied|kinds_different|limits|lists|may_create|merges|mod|moments|named_entries|newer|optional",
      "owner|plans|projects|readers|reading|review_text|reviews|rollouts|sending|show|threads|tool_logs|trials|upstream|who_may"].join("|")})`),
    /^crates\/runner\/src\/git\//, /^crates\/packs\/src\//, /^extensions\/.+\.(mjs|json)$/,
    // What Orchard reads, sends and merges elsewhere. The panel of a kind stands in a closed frame and only suggests.
    /^kinds\/[^/]+\/(?!(check|stand-in)\.\w+$|example\.json$|panel\.html$|cases\/)/,
    /^contracts\/(artifact\/permission|(proposal|reader|request-help|submit-feedback|worker-tools)\/\w+)\.schema\.json$/,
    // All buttons that say yes come from the first and all rows that do from the second. The others hold a tap back while what it is about moves, and know what the owner has read.
    /^web\/src\/ui\/(parts\.tsx|deciding\.tsx|moved\.ts|shown\.ts)$/, /^web\/src\/components\/(command|dropdown-menu)\.tsx$/,
    // The closed frame of a stranger's page, and what that may ask for.
    /^web\/src\/(screens\/Panel\.tsx|ui\/panel\.ts)$/,
    // Which tests of the page run at all, how often one may fail, and who says that they passed.
    /^web\/(playwright(\.\w+)?\.config\.ts|package\.json|scripts\/(?!(look|tailwind)\.ts$).+)$/,
    SCRIPTS],
  ["start", ANSWERS, PACK, core("beforehand|handoff|lead|lib|limit|phase|point|room|run_for|same_agent|tries|wait"),
    store("artifact_links|beforehand|begin|board|checks|conversations|host|interrupts|leads|limits|optional|pauses|plugins|projects|proposals|read|runs|threads|tries|values|waits|workers"),
    host("by_use|worker|orchard/(accounts|asks|attached|beforehand|begin|checks|conversations|disk_room|fault|first|held_room|interrupts|lead|limits|merges|mod|optional|owner|places|plugins|previews|programs|repair|rooms|runs|threads|through|trials|worker)"),
    /^crates\/runner\/src\/(?!git\/|(adapter\/)?stand_in\.rs$)/, /^crates\/runner\/src\/git\/command\.rs$/, /^crates\/packs\/src\/runner\.rs$/, /^contracts\/runner\//, /^runners\/[^/]+\/[^/]+\.(mjs|sh|json)$/,
    // A release without a profile of its own has no points where it fails on purpose, and those can keep a closed room off.
    /^Cargo\.toml$/],
];
/** The other files of crates/. Whoever gives a new one its place here says that it decides none of this, in a strict review. strict.test.mjs refuses one with the words of a decision. */
const DECIDES_NOTHING = [
  /^crates\/[^/]+\/(build\.rs|tests\/|examples\/|demo\/|scripts\/)|^crates\/runner\/src\/(adapter\/)?stand_in\.rs$/,
  core("cases|identity|moment|pace|priority|random"), store("favorites"), host("desk|types|orchard/demo"),
];

const areasOfFile = file => ALL_THREE.some(one => one.test(file)) ? [...AREAS] : DECIDES.filter(([, ...patterns]) => patterns.some(one => one.test(file))).map(([area]) => area);

/** Of a file the bindings and functions used by these names, or all of it `without` the functions like these that stand behind `from`. Most of its other changes are about something else. */
const PARTS = [
  // What a button does with a tap, including what its imports and helpers mean.
  [/^web\/src\/ui\/parts\.tsx$/, { names: ["Act", "Changed", "Create"] }],
  // Of what the page calls, whatever gets no owner and compares nothing with what was on their screen only shows something, and `refused` only has the words.
  [/^crates\/host\/src\/orchard\/owner\.rs$/, { from: "impl OwnerDesk for Orchard {", without: /fn refused\b|^ {4}async fn \w+\(\s*&self\b(?![^{]*(\b(_?owner|_): &str|-> Reply<\(\)>))(?![^]*\boutdated\()/ }],
];
const FUNCTIONS = /^( *)(?:export |pub(?:\([^)]*\))? )?(?:async )?(?:function|fn) (\w+)(?:.*[;}]$|[^]*?^\1\}$)/gm;
/** Functions and types with their body, but none without `pub` inside of an `impl`: that may replace what a trait does by itself. */
const ITEMS = /^(?:( +)(?=pub))?(?:pub(?:\([^)]*\))? )?(?:async )?(?:fn|struct|enum) (\w+)[^;{]*\{\n[^]*?^\1\}$/gm;
/** What in the store may change what is kept: a statement, the end of a transaction, or another function of the store. */
const WRITES = /\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER)\b|\.(execute\w*|commit)\(|\bself\.(?!0\b)|[(,]\s*&?self\s*[,)]/;
/** Without what core and store have now and did not have `before`, if it changes nothing that is kept and nothing in `others` names it. It decides nothing until a rule uses it, and then that rule changed. */
function withoutNew(file, before, now, others) {
  if (!/^crates\/(core|store)\//.test(file) || before === "") return now;
  // A local item can shadow even a glob import without changing a single call.
  const known = new Set(before.match(/\w+/g));
  return now.replaceAll(ITEMS, (all, _, name) => known.has(name) || others.some(text => new RegExp(`\\b${name}\\b`).test(text)) || /^crates\/store\//.test(file) && WRITES.test(all.slice(all.indexOf("{"))) ? all : "");
}

/** Keep module bindings and the functions reachable from a decision. Unrelated components can change how the page looks. */
function withHelpers(text, names) {
  const functions = [...text.matchAll(FUNCTIONS)], byName = Map.groupBy(functions, match => match[2]);
  const bindings = text.replaceAll(FUNCTIONS, "\0").split("\0").filter(part => /\b(import|export|const|let|var|class|enum|namespace)\b|=/.test(part));
  const used = new Set([...names, ...bindings.flatMap(part => part.match(/\w+/g) ?? [])]);
  for (const name of used) {
    for (const [body] of byName.get(name) ?? []) for (const word of body.match(/\w+/g)) used.add(word);
  }
  return [...bindings, ...functions.filter(([, , name]) => used.has(name)).map(([body]) => body)].join("\n");
}

/** What of a file decides something. Two versions with the same are no change of it. Module declarations, comments and its own tests are none of that: `testsGone` counts what is missing of those. */
function decisive(file, text) {
  const [, parts] = PARTS.find(([pattern]) => pattern.test(file)) ?? [];
  const its = /\/tests\.rs$/.test(file) ? "" : parts?.without ? text.replaceAll(FUNCTIONS, (all, _, name, at) => parts.without.test(all) && (at > text.indexOf(parts.from) || name === "refused") ? "" : all) : parts ? withHelpers(text, parts.names) : file.endsWith(".rs") ? text.replaceAll(/^#\[cfg\(test\)\]\nmod \w+ \{\n[^]*?^\}/gm, "") : text;
  const own = file.endsWith(".rs") ? its.replaceAll(/^(pub(\([^)]*\))? )?mod \w+;$/gm, "") : its;
  return own.split("\n").map(line => /\.ya?ml$/.test(file) ? line.trimEnd() : line.trim()).filter(line => line && !(file.endsWith(".sql") ? /^--/ : /^\/\/|^#\[(derive|must_use|allow|expect)\b[^\]]*\]$/).test(line)).join("\n");
}

/** Whether somebody said of a file of crates/ that it decides nothing. */
export const isOrdinary = file => areasOfFile(file).length === 0 && DECIDES_NOTHING.some(one => one.test(file));

/** Of a file with tests, the areas that it guards by the lists here, whatever its mark says. */
function guardedBy(file) {
  if (/^web\/tests\/panel\/.*\.ts$/.test(file) || SCRIPTS.test(file.replace(/\.test\.mjs$/, ".mjs")) || GUARDS_OF_PAGE.some(name => file === `web/tests/browser/${name}.spec.ts`)) return ["rights"];
  if (/^crates\/[^/]+\/src\//.test(file)) return areasOfFile(file.replace(/\/tests\.rs$/, ".rs"));
  const [, program] = /^(?:journeys|crates\/[^/]+\/tests)\/([\w-]+)\.rs$/.exec(file) ?? [];
  return AREAS.filter(one => hostTestsOfAreas([one]).includes(file) || program && guardsOfAreas([one]).includes(program));
}
/** The files of crates/ that hold rules of these areas and have tests inside. */
export const insideOf = (folder, areas) => execFileSync("git", ["ls-files", "crates/*/src/*.rs"], { cwd: folder, encoding: "utf8" }).split("\n")
  .filter(file => file && guardedBy(file).some(one => areas.includes(one)) && existsSync(join(folder, file)) && HAS_TEST.test(readFileSync(join(folder, file), "utf8")));

/** The lines that begin a test, and those that keep one from running. */
const TEST = /^#\[(\w+::)?test\b|^(for \(.*\) )?(test|it)\(|^def test_/, LEFT_OUT = new RegExp([
  /^@(unittest\.|pytest\.mark\.)?(skip|xfail|expectedFailure)|\bself\.skipTest\(|\braise (unittest\.)?SkipTest\b/, /^(#\[(\w+::)?test\b.*\] *)?#!?\[(ignore|cfg_attr\b.*\bignore|cfg\((?!test\)))/,
  /\b(test|it|describe)\.(skip|fixme|only|todo)\(|\bt\.(skip|todo)\(|\b(skip|todo)["']?: |\bof \[\]\)/,
].map(one => one.source).join("|"));

/** The areas that lost a mark in this file, or a test that a mark of theirs is about. */
function lostIn(file, before, now, isGone) {
  if (!hasTests(file, before)) return [];
  const [old, its] = [before, now].map(text => guardsIn(file, text)), has = (some, word, name) => some.tests.some(one => one.name === name && one.words.includes(word));
  // A kind can lose a whole case without losing a line that begins like a test.
  const kindChanged = /^kinds\//.test(file) && before !== now;
  // One that said nothing yet counts as all, and whoever says now what it guards takes nothing away but with "nothing".
  const words = kindChanged || isGone || now === "" || !old.all && its.all?.words.length === 0 ? whatGuards(file, before)?.words ?? [] : [...old.all?.words ?? [], ...old.tests.flatMap(one => one.words)]
    .filter(word => its.all && !its.all.words.includes(word) && (old.all?.words.includes(word) || old.tests.some(one => one.words.includes(word) && !has(its, word, one.name))));
  return AREAS.filter(area => words.some(word => AREA_OF[word] === area));
}

/** Each file that differs between two commits, with whether that is more than comments and names, how many tests it has less and which areas lost a mark. Without `to` it is what stands in the folder. */
export function changesOf(folder, from, to) {
  const git = (...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
  const at = (commit, file) => {
    try {
      return commit ? git("show", `${commit}:${file}`) : readFileSync(join(folder, file), "utf8");
    } catch {
      return "";
    }
  };
  // Each has a word that begins with its rights before and now, and then its name.
  const raw = git("diff", "--no-renames", "--raw", "-z", from, ...(to ? [to] : [])).split("\0"), more = to ? [] : git("ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean);
  const changed = new Map(raw.flatMap((one, at) => one.startsWith(":") ? [[raw[at + 1], one.slice(1).split(" ")]] : []));
  const pairs = [...changed.keys(), ...more].map(file => ({ file, before: at(from, file), now: at(to, file) }));
  return pairs.map(({ file, before, now }) => {
    const lines = [before, now].map(text => text.split("\n").map(line => line.trim()));
    const tests = lines.map(its => its.filter(line => TEST.test(line)).length), leftOut = lines.map(its => its.filter(line => LEFT_OUT.test(line)));
    // Each line that was not there before counts, or one that goes away would hide another one that comes, and nobody would see that a condition got wider.
    for (const line of leftOut[0]) if (leftOut[1].includes(line)) leftOut[1].splice(leftOut[1].indexOf(line), 1);
    // What the Host shows or hands on of something new reaches somebody, also if the file that does it decides nothing.
    const others = pairs.filter(one => one.file !== file && /^crates\/[^/]+\/src\/(?!.*\/tests\.rs$)/.test(one.file)).map(one => one.now);
    const [was, is] = changed.get(file) ?? [], mayRun = was !== is && ![was, is].includes("000000");
    const testsGone = Math.max(tests[0] - tests[1], leftOut[1].length, 0);
    return { file, isNew: was === "000000" || !changed.has(file), decides: mayRun || decisive(file, before) !== decisive(file, withoutNew(file, before, now, others)), testsGone, lost: lostIn(file, before, now, testsGone > 0) };
  });
}

/** What makes a change strict: each area with the files that do. */
export function whyStrict(changes) {
  const why = Object.fromEntries(AREAS.map(one => [one, []]));
  for (const { file, isNew, decides, testsGone, lost = [] } of changes.filter(({ file }) => !file.endsWith(".md"))) {
    const its = decides ? areasOfFile(file) : [];
    // A new one also where the others decide nothing, because nobody has read it yet.
    if (decides && /^crates\//.test(file) && its.length === 0 && (!DECIDES_NOTHING.some(one => one.test(file)) || isNew && /^crates\/[^/]+\/(src\/|build\.rs$|Cargo\.toml$)/.test(file))) its.push(...AREAS);
    // Whether a test that is still there asks for less nobody can tell by its lines, so each reviewer has to say that.
    if (testsGone > 0) its.push(...guardedBy(file));
    its.push(...lost);
    for (const one of new Set(its)) why[one].push(file);
  }
  return why;
}
/** Those of the areas whose guards can notice something. The scripts have tests of their own, which run anyway. */
export const toGuard = (why, asked) => AREAS.filter(one => asked.includes(one) || why[one].some(file => !SCRIPTS.test(file)));
export const areasOf = changes => AREAS.filter((area) => whyStrict(changes)[area].length > 0);

/**
 * Each line such as `Strict: data, rights` in this text, and the areas that it names. After "no" only the name of an area counts, and any other word that nobody knows
 * counts as all of them, because it asked for something. `isPlain` is one with nothing beside "no" or its areas. In any other an area can count that nobody meant.
 */
export function strictLines(text) {
  return [...(text ?? "").replaceAll("\r", "").matchAll(/^[ *_`-]*Strict[*_`]*:[*_` ]*(.*)$/gim)].map(([line, said]) => {
    const words = said.toLowerCase().split(/[^a-z]+/).filter(one => one && one !== "and"), isOfAreas = words.every(one => AREAS.includes(one)), asked = words[0] === "no" || isOfAreas ? words : AREAS;
    return { line: line.trim(), areas: AREAS.filter(one => asked.includes(one)), isPlain: isOfAreas || words.join() === "no" };
  });
}
export function saidStrict(...texts) {
  const lines = texts.flatMap(strictLines);
  return AREAS.filter(area => lines.some(one => one.areas.includes(area)));
}
