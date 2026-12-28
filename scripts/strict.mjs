// Which changes get a strict review and every test of their area before they merge: those of the data, of who may do what,
// and of what starts an agent, its room and the plugins. docs/decisions/005-join.md says why.
//
// The table names only the files that hold the rules themselves, and of a few the functions that do. It can only be widened, never narrowed: a line `Strict: rights` in the
// text of a pull request or in a review adds an area, and nothing takes one away. In crates/ a file that stands in neither
// list counts as all of them.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GUARDS, GUARDS_OF_PAGE } from "./quick.mjs";
import { TEST as HAS_TEST } from "./rust-files.mjs";

export const AREAS = ["data", "rights", "start"];
/** Of quick.mjs, what guards an area. Of the slow ones each has those that found something of it. */
const ITS = {
  data: { groups: ["data"], slow: ["seven-steps", "wait-for-others"], host: [] },
  rights: { groups: ["rights", "outside"], slow: ["let-a-bot-merge", "open-as-an-artifact", "seven-steps", "what-is-told"], host: ["proof", "stranger"] },
  start: { groups: ["start", "room", "plugins", "accounts"], slow: ["build-on-others", "seven-steps", "wait-for-others"], host: ["one-tap", "tries"] },
};
/** The programs of Rust tests that guard these areas, the slow ones too. */
export const guardsOfAreas = areas => [...new Set(areas.flatMap(one => [...ITS[one].groups.flatMap(group => GUARDS[group]), ...ITS[one].slow]))].sort();

/** The same against a real Host. */
export const hostTestsOfAreas = areas => areas.flatMap(one => ITS[one].host).map(name => `web/tests/host/${name}.spec.ts`);

const core = names => new RegExp(`^crates/core/src/(${names})(\\.rs|/)`), store = names => new RegExp(`^crates/store/src/(${names})(\\.rs$|/)`), host = names => new RegExp(`^crates/host/src/(${names})(\\.rs|/)`);
const SCRIPTS = /^\.github\/workflows\/|^scripts\/((budget|chance|check|check-repo|lane|merge|nearest|on-a-mac|quick|repeat|rust-files|rust-tests|strict(\.test)?|what-ran|what-to-check)\.mjs|github\/(checks\.mjs|before-job\.sh))$/;
const DECIDES = [
  ["data", /^crates\/store\/src\/(schema|host)\.sql$/, store("archives|copy|drops|lib|rebuild"), host("data|orchard/(before_upgrade|go_back|unsaved)")],
  ["rights", core("accept|artifact|comment|delivery|effective|loose_words|may_create|own_work|phase|question|request|review|rollout|stack|touched"),
    store(["action_rules|archives|artifact_actions|artifact_links|artifact_moments|artifacts|board|checks|commands|contained|drafts|events|home|host|identities|initiatives|kinds|lead_accepts|lead_marks|left_out|overrides|own_words",
      "projects|proposals|read|readers|requests|requests_outside|results|reviews|rollouts|sendings|sessions|talk|tasks|threads|who_accepts|wishes|words"].join("|")),
    host("bridge|crowd|door|evidence_file|feed|files|guard|lib|link|main|own_parts|owner|panel|proof|reader|room_tools|run_file|schema|secret|server|tools|turns"),
    host(`orchard/(${["accepts|acting|agents_outside|artifacts|brief|bundles|downloads|drafts|evidence|fits|follow|found|incoming|kinds|kinds_copied|kinds_different|lists|may_create|merges|moments|named_entries|newer",
      "owner|plans|projects|readers|reading|review_text|reviews|rollouts|sending|show|threads|tool_logs|trials|upstream|who_may"].join("|")})`),
    /^crates\/runner\/src\/git\//, /^crates\/packs\/src\//, /^kinds\/[^/]+\/kind\.json$/, /^extensions\/run-checks\/[^/]+\.(mjs|json)$/,
    /^contracts\/(artifact\/permission|(proposal|reader|request-help|submit-feedback|worker-tools)\/\w+)\.schema\.json$/,
    // All buttons that say yes come from the first, the second holds a tap back while what it is about moves, and the third knows what the owner has read.
    /^web\/src\/ui\/(parts\.tsx|moved\.ts|shown\.ts)$/,
    // Which tests of the page run at all, and how often one may fail.
    /^web\/playwright(\.\w+)?\.config\.ts$/,
    // What decides that a change may merge, or says that it passed.
    SCRIPTS],
  ["start", core("beforehand|handoff|lead|lib|phase|point|room|run_for|same_agent|tries|wait"),
    store("beforehand|begin|board|checks|conversations|host|leads|pauses|plugins|projects|proposals|runs|threads|tries|values|waits|workers"),
    host("by_use|worker|orchard/(accounts|asks|attached|beforehand|begin|checks|conversations|disk_room|first|held_room|lead|merges|mod|owner|places|plugins|previews|programs|repair|rooms|runs|threads|through|trials|worker)"),
    /^crates\/runner\/src\/(?!git\/|adapter\/(left|models|stand_in)\.rs$|stand_in\.rs$)/, /^crates\/runner\/src\/git\/command\.rs$/, /^crates\/packs\/src\/runner\.rs$/, /^contracts\/runner\//, /^runners\/[^/]+\/[^/]+\.(mjs|sh|json)$/],
];
/** The other files of crates/. Whoever gives a new one its place here says that it decides none of this, in a strict review. strict.test.mjs refuses one with the words of a decision. */
const DECIDES_NOTHING = [
  /^crates\/[^/]+\/(Cargo\.toml|build\.rs|tests\/|examples\/|demo\/|scripts\/)|^crates\/runner\/src\/(adapter\/(left|models|stand_in)\.rs$|stand_in\.rs$)/,
  core("cases|document|identity|initiative|moment|pace|priority|random"), store("favorites"), host("desk|types|orchard/(demo|fault)"),
];

const areasOfFile = file => DECIDES.filter(([, ...patterns]) => patterns.some(one => one.test(file))).map(([area]) => area);

/** Of a file only the functions with these names, those that hold such a word, or all of it `without` the functions like these that stand behind `from`. Most of its other changes are about something else. */
const PARTS = [
  // What a button does with a tap. The rest is how the page looks.
  [/^web\/src\/ui\/parts\.tsx$/, { names: ["Act", "Changed", "Create"] }],
  // What begins, looks before a start, and ends. The rest hands on what the others say.
  [/^crates\/host\/src\/orchard\/mod\.rs$/, { names: ["ask_before_start", "ask_in_time", "ask_its_plugin", "ask_right_now", "begin", "close", "is_closing", "just_said_no", "look_after", "open"] }],
  // Of what the page calls, whatever gets no owner and compares nothing with what was on their screen only shows something, and `refused` only has the words.
  [/^crates\/host\/src\/orchard\/owner\.rs$/, { from: "impl OwnerDesk for Orchard {", without: /fn refused\b|^ {4}async fn \w+\(\s*&self\b(?![^{]*(\b(_?owner|_): &str|-> Reply<\(\)>))(?![^]*\boutdated\()/ }],
  // What waits for somebody, which agents and connected tools read too.
  [/^crates\/host\/src\/orchard\/show\.rs$/, { word: /\bInboxItem\b/ }],
];
const FUNCTIONS = /^( *)(?:export |pub(?:\([^)]*\))? )?(?:async )?(?:function|fn) (\w+)(?:.*[;}]$|[^]*?^\1\}$)/gm;
/** Functions and types with their body, but none without `pub` inside of an `impl`: that may replace what a trait does by itself. */
const ITEMS = /^(?:( +)(?=pub))?(?:pub(?:\([^)]*\))? )?(?:async )?(?:fn|struct|enum) (\w+)[^;{]*\{\n[^]*?^\1\}$/gm;
/** What in the store may change what is kept: a statement, the end of a transaction, or another function of the store. */
const WRITES = /\b(INSERT|UPDATE|DELETE|REPLACE|DROP|ALTER)\b|\.(execute\w*|commit)\(|\bself\.(?!0\b)|[(,]\s*&?self\s*[,)]/;
/** Without what core and store have now and did not have `before`, if it changes nothing that is kept and nothing in `others` names it. It decides nothing until a rule uses it, and then that rule changed. */
function withoutNew(file, before, now, others) {
  if (!/^crates\/(core|store)\//.test(file) || before === "") return now;
  const known = new Set([...before.matchAll(ITEMS)].map(([, , name]) => name));
  return now.replaceAll(ITEMS, (all, _, name) => known.has(name) || others.some(text => new RegExp(`\\b${name}\\b`).test(text)) || /^crates\/store\//.test(file) && WRITES.test(all.slice(all.indexOf("{"))) ? all : "");
}

/** What of a file decides something. Two versions with the same are no change of it. The names it uses, comments and its own tests are none of that: `testsGone` counts what is missing of those. */
function decisive(file, text) {
  const [, parts] = PARTS.find(([pattern]) => pattern.test(file)) ?? [];
  const its = /\/tests\.rs$/.test(file) ? "" : parts?.without ? text.replaceAll(FUNCTIONS, (all, _, name, at) => parts.without.test(all) && (at > text.indexOf(parts.from) || name === "refused") ? "" : all) : parts ? [...text.matchAll(FUNCTIONS)].filter(([all, , name]) => parts.names?.includes(name) || parts.word?.test(all)).map(([all]) => all).join("\n") : file.endsWith(".rs") ? text.replaceAll(/^#\[cfg\(test\)\]\nmod \w+ \{\n[^]*?^\}/gm, "") : text;
  const own = file.endsWith(".rs") ? its.replaceAll(/^(pub(\([^)]*\))? )?(use (?:(?! as (?!_\b))[^;])+|mod \w+);$/gm, "") : its;
  return own.split("\n").map(line => /\.ya?ml$/.test(file) ? line.trimEnd() : line.trim()).filter(line => line && !(file.endsWith(".sql") ? /^--/ : /^\/\/|^#\[(derive|must_use|allow|expect)\b[^\]]*\]$/).test(line)).join("\n");
}

/** Whether somebody said of a file of crates/ that it decides nothing. */
export const isOrdinary = file => areasOfFile(file).length === 0 && DECIDES_NOTHING.some(one => one.test(file));

/** Of a file with tests, the areas that it guards. */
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
const TEST = /^#\[(\w+::)?test\b|^(test|it)\(/, LEFT_OUT = /^#\[(ignore|cfg_attr\b.*\bignore|cfg\((?!test\)))|\b(test|it|describe)\.(skip|fixme|only|todo)\(|\b(skip|todo): /;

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
  // Each has a word that begins with its rights before and now, and then its name.
  const raw = git("diff", "--no-renames", "--raw", "-z", from, ...(to ? [to] : [])).split("\0"), more = to ? [] : git("ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean);
  const changed = new Map(raw.flatMap((one, at) => one.startsWith(":") ? [[raw[at + 1], one.slice(1).split(" ")]] : []));
  const pairs = [...changed.keys(), ...more].map(file => ({ file, before: at(from, file), now: at(to, file) }));
  return pairs.map(({ file, before, now }) => {
    const lines = [before, now].map(text => text.split("\n").map(line => line.trim()));
    const [tests, leftOut] = [TEST, LEFT_OUT].map(pattern => lines.map(its => its.filter(line => pattern.test(line)).length));
    // What the Host shows or hands on of something new reaches somebody, also if the file that does it decides nothing.
    const others = pairs.filter(one => one.file !== file && /^crates\/[^/]+\/src\/(?!.*\/tests\.rs$)/.test(one.file)).map(one => one.now);
    const [was, is] = changed.get(file) ?? [], mayRun = was !== is && ![was, is].includes("000000");
    return { file, isNew: was === "000000" || !changed.has(file), decides: mayRun || decisive(file, before) !== decisive(file, withoutNew(file, before, now, others)), testsGone: Math.max(tests[0] - tests[1], leftOut[1] - leftOut[0], 0) };
  });
}

/** What makes a change strict: each area with the files that do. */
export function whyStrict(changes) {
  const why = Object.fromEntries(AREAS.map(one => [one, []]));
  for (const { file, isNew, decides, testsGone } of changes.filter(({ file }) => !file.endsWith(".md"))) {
    const its = decides ? areasOfFile(file) : [];
    // A new one also where the others decide nothing, because nobody has read it yet.
    if (decides && /^crates\//.test(file) && its.length === 0 && (!DECIDES_NOTHING.some(one => one.test(file)) || isNew && /^crates\/[^/]+\/(src\/|build\.rs$|Cargo\.toml$)/.test(file))) its.push(...AREAS);
    // Whether a test that is still there asks for less nobody can tell by its lines, so each reviewer has to say that.
    if (testsGone > 0) its.push(...guardedBy(file));
    for (const one of new Set(its)) why[one].push(file);
  }
  return why;
}
/** Those of the areas whose guards can notice something. The scripts have tests of their own, which run anyway. */
export const toGuard = (why, asked) => AREAS.filter(one => asked.includes(one) || why[one].some(file => !SCRIPTS.test(file)));
export const areasOf = changes => AREAS.filter((area) => whyStrict(changes)[area].length > 0);

/** The areas that lines such as `Strict: data, rights` in these texts name. After "no" only the name of an area counts, and any other word that nobody knows counts as all of them, because it asked for something. */
export function saidStrict(...texts) {
  const lines = texts.flatMap(text => [...(text ?? "").replaceAll("\r", "").matchAll(/^[ *_`-]*Strict[*_`]*:[*_` ]*(.*)$/gim)].map(([, said]) => said.toLowerCase().split(/[^a-z]+/).filter(one => one && one !== "and")));
  const asked = lines.flatMap(words => words[0] === "no" || words.every(one => AREAS.includes(one)) ? words : AREAS);
  return AREAS.filter(one => asked.includes(one));
}
