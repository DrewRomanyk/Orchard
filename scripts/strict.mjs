// Which changes get a strict review and every test of their area before they merge: those of the data, of who may do what,
// and of what starts an agent, its room and the plugins. docs/decisions/005-join.md says why.
//
// The table names only the files that hold the rules themselves. It can only be widened, never narrowed: a line `Strict: rights` in the
// text of a pull request or in a review adds an area, and nothing takes one away. In crates/ a file that stands in neither
// list counts as all of them.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GUARDS, GUARDS_OF_PAGE, SLOW } from "./quick.mjs";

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
  ["rights", core("accept|artifact|effective|may_create"),
    store("action_rules|kinds|lead_accepts|overrides|readers|requests_outside|reviews|sendings|sessions|who_accepts|wishes"),
    host("bridge|crowd|door|guard|link|owner|proof|reader|room_tools|secret|orchard/(accepts|acting|kinds|kinds_different|may_create|owner|readers|who_may)"),
    /^contracts\/artifact\/permission\.schema\.json$/,
    // All buttons that say yes come from the first, and the second holds a tap back while what it is about moves.
    /^web\/src\/ui\/(parts\.tsx|moved\.ts)$/,
    // What decides that a change may merge.
    /^\.github\/|^scripts\/(budget|chance|chance-issues|check|check-repo|merge|quick|repeat|rust-tests|strict|what-ran|what-to-check)\.mjs$|^scripts\/github\//],
  ["start", core("beforehand|lead|room|run_for|same_agent|tries|wait"),
    store("beforehand|leads|pauses|plugins|runs|tries|waits|workers"),
    host("by_use|worker|orchard/(accounts|attached|beforehand|first|held_room|lead|plugins|rooms|runs|through|worker)"),
    /^crates\/runner\/src\/(?!git\/)/, /^crates\/packs\/src\/runner\.rs$/, /^contracts\/runner\//, /^runners\/[^/]+\/[^/]+\.(mjs|sh|json)$/],
];
/** The other files of crates/. Whoever gives a new one its place here says that it decides none of this, in a strict review. */
const DECIDES_NOTHING = [
  /^crates\/[^/]+\/(Cargo\.toml|build\.rs|tests\/|examples\/|demo\/|scripts\/)|^crates\/runner\/src\/git\/|^crates\/packs\/src\//,
  core("cases|comment|delivery|document|handoff|identity|initiative|lib|loose_words|own_work|pace|phase|point|priority|question|random|request|review|stack|touched"),
  store("archives|artifact_actions|artifact_links|artifact_moments|artifacts|board|checks|commands|contained|conversations|drafts|drops|events|favorites|home|host|identities|initiatives|lead_marks|left_out|own_words|projects|proposals|read|requests|results|talk|tasks|threads|values|words"),
  host("desk|evidence_file|feed|files|lib|main|own_parts|panel|run_file|schema|server|tools|turns|types"),
  host(`orchard/(${["agents_outside|artifacts|asks|brief|bundles|checks|conversations|demo|disk_room|downloads|drafts|evidence|fault|fits|follow|found|incoming|kinds_copied|lists|merges|mod|moments|named_entries|newer|places|plans|previews|programs|projects",
    "reading|repair|review_text|reviews|sending|show|threads|tool_logs|trials|unsaved|upstream"].join("|")})`),
];

/** Of a file with tests, the areas that it guards. */
function guardedBy(file) {
  const [, program] = /^(?:journeys|crates\/[^/]+\/tests)\/([\w-]+)\.rs$/.exec(file) ?? [], [, page] = /^web\/tests\/browser\/([\w-]+)\.spec\.ts$/.exec(file) ?? [];
  if (GUARDS_OF_PAGE.includes(page) || /^scripts\/.*\.test\.mjs$/.test(file)) return ["rights"];
  const ofHost = AREAS.filter(one => hostTestsOfAreas([one]).includes(file));
  if (ofHost.length > 0) return ofHost;
  return program ? AREAS.filter(one => guardsOfAreas([one]).includes(program)) : [];
}
/** What keeps a test from running, or lets it pass without its work. */
const LEFT_OUT = /#\[(ignore|cfg_attr\b.*\bignore)|\.(skip|fixme|only|todo)\(|\b(skip|todo): /;

/** What decides nothing: a comment, and a line that only says that a module is there. */
const SAYS_NOTHING = { rs: /^(\/\/|(pub(\(\w+\))? )?mod \w+;$)/, mjs: /^\/\//, ts: /^\/\//, tsx: /^\/\//, sql: /^--/ };

/** Each file that differs between two commits, with the lines that a change takes away and adds, but for those that decide nothing. Without `to` it is what stands in the folder. */
export function changesOf(folder, from, to) {
  const git = (...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8", maxBuffer: 1 << 28 }), between = to ? [from, to] : [from];
  const fresh = to ? [] : git("ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean).map(file => ({ file, gone: [], added: readFileSync(join(folder, file), "utf8").split("\n") }));
  return [...git("diff", "--no-renames", "--name-only", "-z", ...between).split("\0").filter(Boolean).map((file) => {
    const lines = git("diff", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", "-U0", ...between, "--", file).split("\n"), at = lines.findIndex(line => line.startsWith("@@"));
    // One without lines, such as a picture, or a file that only got other rights.
    if (at < 0) return { file, gone: [], added: [""] };
    const which = sign => lines.slice(at).filter(line => line.startsWith(sign)).map(line => line.slice(1).trim()).filter(line => line && !SAYS_NOTHING[/\w+$/.exec(file)?.[0]]?.test(line));
    return { file, gone: which("-"), added: which("+") };
  }), ...fresh];
}

/** Each line that begins a test, and each that asks for something in one. */
const ASKS = [/^#\[(\w+::)?test\b|^(\w+\()?(test|it|describe)\(/, /\b(assert\w*!?|expect\w*|refuses\w*)\b/];
/**
 * Whether fewer tests or fewer of the lines that ask for something stand there than before, or one no longer runs. Nobody can
 * tell by a line that is only different whether it asks for less, so each reviewer has to say that.
 */
const isLoosened = ({ gone, added }) => ASKS.some(asks => gone.filter(line => asks.test(line)).length > added.filter(line => asks.test(line)).length)
  || added.some(line => LEFT_OUT.test(line) && !gone.includes(line));

/** What makes a change strict: each area with the files that do. */
export function whyStrict(changes) {
  const why = Object.fromEntries(AREAS.map(one => [one, []]));
  for (const change of changes.filter(({ file, gone, added }) => !file.endsWith(".md") && gone.length + added.length > 0)) {
    const { file } = change, its = DECIDES.filter(([, ...patterns]) => patterns.some(one => one.test(file))).map(([area]) => area);
    if (/^crates\//.test(file) && its.length === 0 && !DECIDES_NOTHING.some(one => one.test(file))) its.push(...AREAS);
    if (isLoosened(change)) its.push(...guardedBy(file));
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
