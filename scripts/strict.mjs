// Which changes get a strict review and every test of their area before they merge: those of the data, of who may do what,
// and of what starts an agent, its room and the plugins. docs/decisions/005-join.md says why.
//
// The table names only the files that hold the rules themselves, and of a few the functions that do. It can only be widened, never narrowed: a line `Strict: rights` in the
// text of a pull request or in a review adds an area, and nothing takes one away. In crates/ a file that stands in neither
// list counts as all of them.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GUARDS } from "./quick.mjs";

export const AREAS = ["data", "rights", "start"];
/** Of quick.mjs, what guards an area. Of the slow ones each has those that found something of it. */
const ITS = {
  data: { groups: ["data"], slow: ["seven-steps", "wait-for-others"], host: [] },
  rights: { groups: ["rights"], slow: ["let-a-bot-merge", "open-as-an-artifact", "seven-steps", "what-is-told"], host: ["proof", "stranger"] },
  start: { groups: ["start", "room", "plugins"], slow: ["build-on-others", "seven-steps", "wait-for-others"], host: ["one-tap", "tries"] },
};
/** The programs of Rust tests that guard these areas, the slow ones too. */
export const guardsOfAreas = areas => [...new Set(areas.flatMap(one => [...ITS[one].groups.flatMap(group => GUARDS[group]), ...ITS[one].slow]))].sort();

/** The same against a real Host. */
export const hostTestsOfAreas = areas => areas.flatMap(one => ITS[one].host).map(name => `web/tests/host/${name}.spec.ts`);

const core = names => new RegExp(`^crates/core/src/(${names})(\\.rs|/)`), store = names => new RegExp(`^crates/store/src/(${names})(\\.rs$|/)`), host = names => new RegExp(`^crates/host/src/(${names})(\\.rs|/)`);
const DECIDES = [
  ["data", /^crates\/store\/src\/(schema|host)\.sql$/, store("copy|lib|rebuild"), host("data|orchard/(before_upgrade|go_back)")],
  ["rights", core("accept|artifact|effective|may_create|rollout"),
    store("action_rules|kinds|lead_accepts|overrides|readers|requests_outside|reviews|rollouts|sendings|sessions|who_accepts|wishes"),
    host("bridge|crowd|door|evidence_file|guard|link|owner|panel|proof|reader|room_tools|secret|server|tools|orchard/(accepts|acting|kinds|kinds_different|may_create|owner|readers|rollouts|who_may)"),
    /^contracts\/artifact\/permission\.schema\.json$/,
    // All buttons that say yes come from the first, and the second holds a tap back while what it is about moves.
    /^web\/src\/ui\/(parts\.tsx|moved\.ts)$/,
    // What decides that a change may merge.
    /^\.github\/workflows\/|^scripts\/(merge|strict)\.mjs$/],
  ["start", core("beforehand|lead|room|run_for|same_agent|tries|wait"),
    store("beforehand|begin|leads|pauses|plugins|runs|tries|waits|workers"),
    host("by_use|worker|orchard/(attached|beforehand|begin|first|held_room|lead|plugins|rooms|runs|through|worker)"),
    /^crates\/runner\/src\/(?!git\/|adapter\/(left|models|stand_in)\.rs$|stand_in\.rs$)/, /^crates\/packs\/src\/runner\.rs$/, /^contracts\/runner\//, /^runners\/[^/]+\/[^/]+\.(mjs|sh|json)$/],
];
/** The other files of crates/. Whoever gives a new one its place here says that it decides none of this, in a strict review. */
const DECIDES_NOTHING = [
  /^crates\/[^/]+\/(Cargo\.toml|build\.rs|tests\/|examples\/|demo\/|scripts\/)|^crates\/runner\/src\/(git\/|adapter\/(left|models|stand_in)\.rs$|stand_in\.rs$)|^crates\/packs\/src\//,
  core("cases|comment|delivery|document|handoff|identity|initiative|lib|loose_words|moment|own_work|pace|phase|point|priority|question|random|request|review|stack|touched"),
  store("archives|artifact_actions|artifact_links|artifact_moments|artifacts|board|checks|commands|contained|conversations|drafts|drops|events|favorites|home|host|identities|initiatives|lead_marks|left_out|own_words|projects|proposals|read|requests|results|talk|tasks|threads|values|words"),
  host("desk|feed|files|lib|main|own_parts|run_file|schema|turns|types"),
  host(`orchard/(${["accounts|agents_outside|artifacts|asks|brief|bundles|checks|conversations|demo|disk_room|downloads|drafts|evidence|fault|fits|follow|found|incoming|kinds_copied|lists|merges|mod|moments|named_entries|newer|places|plans|previews|programs|projects",
    "reading|repair|review_text|reviews|sending|show|threads|tool_logs|trials|unsaved|upstream"].join("|")})`),
];

const areasOfFile = file => DECIDES.filter(([, ...patterns]) => patterns.some(one => one.test(file))).map(([area]) => area);

/** The functions with these names in a file, or those that hold such a word. Of these files nothing else decides, and most of their changes are about something else. */
const PARTS = [
  // What a button does with a tap. The rest is how the page looks.
  [/^web\/src\/ui\/parts\.tsx$/, { names: ["Act", "Create"] }],
  // Whatever compares here what was on screen says so with this. The rest shows something or hands a tap on, and `refused` only has the words.
  [/^crates\/host\/src\/orchard\/owner\.rs$/, { word: /^(?!.*fn refused\b)[^]*\boutdated\(/ }],
];
const FUNCTIONS = /^( *)(?:export |pub(?:\([^)]*\))? )?(?:async )?(?:function|fn) (\w+)[^]*?^\1\}/gm;
/** Functions and types with their body, but none without `pub` inside of an `impl`: that may replace what a trait does by itself. */
const ITEMS = /^(?:( +)(?=pub))?(?:pub(?:\([^)]*\))? )?(?:async )?(?:fn|struct|enum) (\w+)[^;{]*\{\n[^]*?^\1\}/gm;
/** What in the store may change what is kept: a statement, the end of a transaction, or another function of the store. */
const WRITES = /\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER)\b|\.(execute|commit)\(|\bself\.(?!0\b)|[(,]\s*&?self\s*[,)]/;
/** Without what core and store have now and did not have `before`, if it changes nothing that is kept. It decides nothing until a rule uses it, and then that rule changed. */
function withoutNew(file, before, now) {
  if (!/^crates\/(core|store)\//.test(file) || before === "") return now;
  const known = new Set([...before.matchAll(ITEMS)].map(([, , name]) => name));
  return now.replaceAll(ITEMS, (all, _, name) => known.has(name) || /^crates\/store\//.test(file) && WRITES.test(all.slice(all.indexOf("{"))) ? all : "");
}

/** What of a file decides something. Two versions with the same are no change of it. The names it uses, comments and its own tests are none of that: `testsGone` counts what is missing of those. */
function decisive(file, text) {
  const [, parts] = PARTS.find(([pattern]) => pattern.test(file)) ?? [];
  const its = /\/tests\.rs$/.test(file) ? "" : parts ? [...text.matchAll(FUNCTIONS)].filter(([all, , name]) => parts.names?.includes(name) || parts.word?.test(all)).map(([all]) => all).join("\n") : file.endsWith(".rs") ? text.replaceAll(/^#\[cfg\(test\)\]\nmod \w+ \{\n[^]*?^\}/gm, "") : text;
  if (/^crates\/host\/src\/owner\.rs$/.test(file)) {
    // Who may use each way in, and what the ways do that are open to more than the owner.
    const ways = its.match(/\bAccess::\w+,[^)]*\)/g) ?? [], named = ways.map(way => /(\w+),?\s*\)$/.exec(way)?.[1]);
    return [...ways, ...[...its.matchAll(FUNCTIONS)].filter(([, , name]) => named.includes(name)).map(([all]) => all)].join("\n").replaceAll(/\s+/g, " ");
  }
  const own = file.endsWith(".rs") ? its.replaceAll(/^(pub(\([^)]*\))? )?(use [^;]+|mod \w+);$/gm, "") : its;
  return own.split("\n").map(line => line.trim()).filter(line => line && !(file.endsWith(".sql") ? /^--/ : /^\/\/|^#\[(derive|must_use|allow|expect)\b/).test(line)).join("\n");
}

/** Of a file with tests, the areas that it guards. */
function guardedBy(file) {
  if (/^web\/tests\/panel\/.*\.ts$|^scripts\/(merge|strict)\.test\.mjs$/.test(file)) return ["rights"];
  if (/^crates\/[^/]+\/src\//.test(file)) return areasOfFile(file.replace(/\/tests\.rs$/, ".rs"));
  const [, program] = /^(?:journeys|crates\/[^/]+\/tests)\/([\w-]+)\.rs$/.exec(file) ?? [];
  return AREAS.filter(one => hostTestsOfAreas([one]).includes(file) || program && guardsOfAreas([one]).includes(program));
}
/** The lines that begin a test, and those that keep one from running. */
const TEST = /^#\[(\w+::)?test\b|^(test|it)\(/, LEFT_OUT = /^#\[(ignore|cfg_attr\b.*\bignore)|\b(test|it|describe)\.(skip|fixme|only|todo)\(|\b(skip|todo): /;

/** Each file that differs between two commits, with whether that is more than comments and names, and how many tests it has less. Without `to` it is what stands in the folder. */
export function changesOf(folder, from, to) {
  const git = (...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
  const at = (commit, file) => {
    try {
      return commit ? git("show", `${commit}:${file}`) : readFileSync(join(folder, file), "utf8");
    } catch {
      return "";
    }
  };
  const files = [...git("diff", "--no-renames", "--name-only", "-z", from, ...(to ? [to] : [])).split("\0"), ...(to ? [] : git("ls-files", "--others", "--exclude-standard", "-z").split("\0"))].filter(Boolean);
  return files.map((file) => {
    const [before, now] = [at(from, file), at(to, file)], lines = [before, now].map(text => text.split("\n").map(line => line.trim()));
    const [tests, leftOut] = [TEST, LEFT_OUT].map(pattern => lines.map(its => its.filter(line => pattern.test(line)).length));
    // Without a word of difference it is something else, such as the right to run it.
    return { file, decides: before === now || decisive(file, before) !== decisive(file, withoutNew(file, before, now)), testsGone: Math.max(tests[0] - tests[1], leftOut[1] - leftOut[0], 0) };
  });
}

/** What makes a change strict: each area with the files that do. */
export function whyStrict(changes) {
  const why = Object.fromEntries(AREAS.map(one => [one, []]));
  for (const { file, decides, testsGone } of changes.filter(({ file }) => !file.endsWith(".md"))) {
    const its = decides ? areasOfFile(file) : [];
    if (decides && /^crates\//.test(file) && its.length === 0 && !DECIDES_NOTHING.some(one => one.test(file))) its.push(...AREAS);
    // Whether a test that is still there asks for less nobody can tell by its lines, so each reviewer has to say that.
    if (testsGone > 0) its.push(...guardedBy(file));
    for (const one of new Set(its)) why[one].push(file);
  }
  return why;
}
export const areasOf = changes => AREAS.filter((area) => whyStrict(changes)[area].length > 0);

/** The areas that lines such as `Strict: data, rights` in these texts name. After "no" only the name of an area counts, and any other word that nobody knows counts as all of them, because it asked for something. */
export function saidStrict(...texts) {
  const lines = texts.flatMap(text => [...(text ?? "").replaceAll("\r", "").matchAll(/^[ *_`-]*Strict[*_`]*:[*_` ]*(.*)$/gim)].map(([, said]) => said.toLowerCase().split(/[^a-z]+/).filter(one => one && one !== "and")));
  const asked = lines.flatMap(words => words[0] === "no" || words.every(one => AREAS.includes(one)) ? words : AREAS);
  return AREAS.filter(one => asked.includes(one));
}
