// What `check.mjs --quick` takes beside the tests that stand nearest to a change: the tests that guard what is touched.
// docs/decisions/005-join.md says why a branch gets no more than that, and what runs before a merge.
//
// budget.mjs says what of it fits into ten minutes. The rows are tried in order, and the first that fits a file counts. A file of a crate that no row knows gets every
// guard, and so does a file that what-to-check.mjs does not know. SLOW guards too, and takes too long for every branch.
// Each quick check names what it left out.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { whatGuards } from "./guards.mjs";

/** Programs of Rust tests by what they guard. */
export const GUARDS = {
  rights: ["a-right-to-open", "accept-a-list", "answer-once", "archive-a-project", "begin-a-project", "change-checks", "connected-tool", "contract", "end-an-initiative", "lead-accepts", "one-conversation", "optional-phases", "pause-a-project",
    "recover-approval", "review-a-pull-request", "show-proof", "sign-in", "survive-handoff", "talk-in-a-thread", "told-once", "who-accepts", "worker-tools"],
  room: ["agent_room", "checks", "closed-room", "held-checks", "locks", "only_gateway", "port", "process", "programs", "project-settings", "room-on-the-disk", "run-in-a-room", "sandbox", "sandbox_linux", "second_mount", "try-a-result", "way_in"],
  accounts: ["adapters", "conversations", "only_gateway", "paid-by-use", "private-tools"],
  start: ["after-a-limit", "at-a-limit", "every-claude-start-asks", "first-things-first", "interrupt-an-agent", "interrupt-and-go-on", "one-agent-per-phase", "one-tap", "pause-a-project", "same-agent", "start-a-thread", "taken-up-again", "tries-again"],
  data: ["as-a-service", "go-back", "killed-host", "room-on-the-disk"],
  outside: ["act-on-an-artifact", "act-only-once", "act-without-asking", "ask-to-open", "git", "merged-is-live", "right-repository"],
  kinds: ["act-on-an-artifact", "bring-in-a-kind", "extensions", "kinds", "make-a-kind-yours", "merged-is-live", "overrides", "packs"],
  plugins: ["plugin-runs", "run-in-a-room", "run-through-a-plugin", "runner_contract"],
};
/** Small ones that found something again and again by 2026-12-28, whatever part of the Host or the store had changed. They come before the other guards. */
export const EVERY_TIME = ["right-repository", "sign-in"];
/** The same for tests against a real Host. */
const EVERY_TIME_AT_HOST = ["stranger", "thread"].map(name => `web/tests/host/${name}.spec.ts`);
const isOfHost = file => /^crates\/(host|store)\//.test(file) && !file.endsWith(".md");
/** Guards that take five to eight minutes of work each, by the times of Athena on 2026-12-27. */
export const SLOW = ["build-on-others", "let-a-bot-merge", "open-as-an-artifact", "seven-steps", "wait-for-others", "what-is-told"];
/** Programs that guard nothing. One in no list here runs with whatever has guards, until somebody gives it a place. */
export const OTHERS = ["ask-and-hear", "follow-an-artifact", "hear-of-a-task", "hear-the-outcome", "kinds-that-come-along", "long_answers", "name-a-project", "name-an-entry", "real", "real-omnigent", "self_check"];

const ALL = Object.keys(GUARDS);
const HOST = names => new RegExp(`^crates/host/src/(orchard/)?(${names.join("|")})(\\.rs|/)`);
const ROWS = [
  [/^crates\/runner\/src\/(adapter\/|claude_names|stand_in|step|toolbox)/, ["accounts", "room"]],
  [/^crates\/runner\/src\/git\//, ["outside"]],
  [/^crates\/runner\/src\/contract\/|^contracts\/runner\//, ["plugins"]],
  [/^crates\/runner\//, ["room", "accounts"]],
  [/^crates\/packs\//, ["kinds", "plugins"]],
  [/^extensions\/.*\//, ["kinds", "plugins", "room"]],
  [/^crates\/core\/src\/room\.rs$/, ["rights", "room", "start", "outside"]],
  [/^crates\/core\//, ["rights", "start", "outside"]],
  [/^crates\/store\/src\/artifact_links\.rs$/, ["rights", "outside", "start"]],
  [/^crates\/store\/src\/(action_rules|artifact\w*|requests_outside|reviews|sendings|wishes)\.rs$/, ["rights", "outside"]],
  [/^crates\/store\/src\/(beforehand|begin|conversations|interrupts|leads|limits|pauses|read|threads|tries|waits)\.rs$/, ["rights", "start"]],
  [/^crates\/store\/src\/(board|comments|drafts|events|favorites|home|identities|lead_marks|values|words)\.rs$/, ["rights"]],
  [HOST(["demo", "feed", "moments", "reading"]), ["rights"]],
  [HOST(["bridge", "crowd", "door", "guard", "link", "owner", "proof", "reader", "readers", "room_tools", "run_file", "schema", "secret", "server", "tools", "turns", "types"]), ["rights", "room"]],
  [HOST(["accounts", "by_use"]), ["rights", "accounts", "start"]],
  [HOST(["checks", "downloads", "previews", "programs", "trials"]), ["rights", "room"]],
  [HOST(["held_room", "rooms"]), ["rights", "room", "accounts", "plugins"]],
  [HOST(["fits", "follow", "found", "incoming", "may_create", "merges", "newer", "review_text", "reviews", "sending", "upstream"]), ["rights", "outside"]],
  [HOST(["acting", "agents_outside", "artifacts", "kinds", "kinds_copied", "kinds_different", "named_entries", "panel", "show", "who_may"]), ["rights", "outside", "kinds"]],
  [HOST(["runs"]), ALL],
  [HOST(["asks", "beforehand", "begin", "brief", "conversations", "first", "interrupts", "lead", "limits", "threads"]), ["rights", "accounts", "start", "data"]],
  [HOST(["worker"]), ["rights", "room", "start", "data"]],
  [HOST(["attached", "plugins", "through"]), ["rights", "room", "accounts", "plugins"]],
  [/^(crates|contracts)\//, ALL],
  [/^(kinds|packs)\//, ["kinds"]],
];

/** The programs that read a page of `docs`, by themselves or by how the Host has to come back. No other guard is about a page. */
const READERS = { "docs/decisions/005-join.md": ["sign-in"], "docs/orchard.service": GUARDS.data };

/**
 * The process beside a worker or a check that ends all that this one left, how it finds that, and what may use how much. Its own tests are quick, and only systemd ends it as
 * an owner's computer does. ready.sh makes the systemd for these tests.
 */
const OF_THE_GUARD = /^(crates\/runner\/src\/(guard|leash|below|group|limits)(\.rs$|\/)|scripts\/github\/ready\.sh$)/;
/** Whether these files need the tests of Orchard as a service. `guards` are the programs that run for them, and `testsWith` those that a file is part of. */
export const needsTheService = (files, guards, testsWith) => guards.includes("as-a-service") || files.some(file => OF_THE_GUARD.test(file) || testsWith(file).some(one => one.target === "as-a-service"));

/** The names of those among these programs of Rust tests that guard what the files touch. */
export function guardsOf(files, isUnknown, programs) {
  const groups = files.flatMap(file => isUnknown(file) ? ALL : /\.md$/.test(file) ? [] : ROWS.find(([pattern]) => pattern.test(file))?.[1] ?? []);
  const guards = [...groups.flatMap(one => GUARDS[one]), ...(files.some(isOfHost) ? EVERY_TIME : [])], placed = [...Object.values(GUARDS).flat(), ...SLOW, ...OTHERS];
  const readers = files.flatMap(file => READERS[file] ?? []);
  return programs.filter(name => guards.includes(name) || readers.includes(name) || guards.length > 0 && !placed.includes(name)).sort();
}

/** The files of tests against a real Host: those that changed, and those that run with every change of its code or the store's. */
export const testsOfHost = files => [...new Set([...files.filter(file => /^web\/tests\/host\/.*\.spec\.ts$/.test(file)), ...(files.some(isOfHost) ? EVERY_TIME_AT_HOST : [])])];

/** What somebody reads or a test looks for: the texts that begin like a sentence or a name, in pieces where something is put in. A `/` behind which a `>` stands ends a tag. */
const textsOf = code => [...new Set([...code.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`\n]*)`|(?<!=)>([^<>{}"`\n]+)(?=[<{]|$)|\} ?([\p{Lu}“][^<>{}\n]*)(?=[<{]|$)|^ *([\p{Lu}“][^<>{}=;\n]*)$|[(\s]\/(?!>)((?:\\.|[^/\\\n])+)\//gmu)]
  .flatMap(found => found.slice(1).filter(Boolean)).flatMap(one => one.split(/\$\{[^}]*\}|\\\w|\.\*|[\^$|]/)).map(one => one.trim())
  .filter(one => one.length > 3 && /^[\p{Lu}“].*\p{Ll}{2}/u.test(one) && !/^\w+[A-Z.]\w*$/.test(one)))];
/** Whether it stands there in whole words. */
function says(text, words) {
  for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + 1)) {
    if (!/[\p{L}\p{N}]$/u.test(text.slice(0, at)) && !/^[\p{L}\p{N}]/u.test(text.slice(at + words.length))) return true;
  }
  return false;
}
/**
 * The files of tests against a real Host that expect a text of a line which a change took away or altered, on the page or in a test of
 * the page, or a longer part of one. Nobody else would play them before the merge, because they stand near no file of the page. A line
 * that only moved is none of these. `diff` has no lines around, and `tests` has the text by the file.
 */
export function hostTestsThatSay(diff, tests) {
  const of = sign => diff.split("\n").filter(line => line.startsWith(sign) && !line.startsWith(sign.repeat(3))).map(line => line.slice(1).trim()), now = new Set(of("+"));
  const gone = textsOf(of("-").filter(line => !now.has(line) && !line.startsWith("import ")).join("\n"));
  return Object.entries(tests).filter(([, code]) => textsOf(code).some(text => gone.some(one => says(text, one) || text.length >= 12 && says(one, text)))).map(([file]) => file).sort();
}

/**
 * The names of all files of web/tests/browser that guard something, by what each says itself. Any change of the page plays them, whatever it changed. By a measurement of
 * 2026-12-29 nearly every change reaches at least 40 of these 53, so to choose among them would save nearly nothing and could leave out the one that matters.
 */
export function guardsOfPage(root) {
  const folder = "web/tests/browser", names = readdirSync(join(root, folder)).filter(name => name.endsWith(".spec.ts")).sort();
  return names.filter(name => whatGuards(`${folder}/${name}`, readFileSync(join(root, folder, name), "utf8"))).map(name => name.replace(".spec.ts", ""));
}
/** Those of them about the closed frame, rights, signing in and what a tap decides. A check with a limit of time plays only these of them, so that its repeats and slow tests of Rust keep theirs. A change of rights plays them on the screen of a phone too. */
export const GUARDS_OF_PAGE = ["accepts", "app", "artifacts", "connected-tools", "decisions", "journey", "pause", "plugins", "proof", "pull-request"];
