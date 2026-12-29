// What each file of tests guards. It says so itself, before its first line of code or right above one test in it:
//
//   // Guards rights: who may accept a result        with # in Python
//   // Guards room, leaves: a program reaches its gateway and nothing else
//   // Guards nothing
//
//   room     what an agent or a check in its closed room can reach
//   leaves   what gets out of a panel, to a stranger or to another service
//   rights   who may start, accept, send, merge, read and sign in
//   tap      what a tap of the owner decides
//   data     what is kept, and that nothing happens twice
//
// Only scripts read it, and no reviewer has to remember it. strict.mjs asks for a strict review
// if a mark or such a test goes away. Which tests a strict check runs stands in quick.mjs and
// strict.mjs, and no mark changes that. A mark above one test can only add to what its file guards.
// A file that says nothing counts as all of it, and the repository check refuses it. Tests inside
// of crates/*/src need no mark: strict.mjs says by their files what they decide.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const WORDS = ["room", "leaves", "rights", "tap", "data"];
/** The area of strict.mjs that a word belongs to. */
export const AREA_OF = { room: "start", leaves: "rights", rights: "rights", tap: "rights", data: "data" };

const FILES = /^(journeys\/.+\.rs|crates\/[^/]+\/tests\/.+\.rs|web\/tests\/(browser|host|panel)\/.*\.spec\.ts|web\/tests\/unit\/.*\.test\.tsx?|scripts\/.*\.test\.mjs|kinds\/[^/]+\/check\.(mjs|py)|(scripts|runners\/[^/]+\/trial)\/.*\.(py|mjs))$/;
/** Tests of a kind have no line that begins each of them, so the whole file is one. */
const WHOLE = /^kinds\//;
/** Tests inside of the code, of which strict.mjs says by their file what they decide, and those of the projects that the demo shows. */
const INSIDE = /^crates\/([^/]+\/src|host\/demo)\//, CODE = /\.(rs|tsx?|[mc]?js|[mc]ts|py)$/;
/** The line that begins a test, with its name. */
const TEST = { rs: /^\s*(?:pub )?(?:async )?fn (\w+)/, py: /^\s*def (test_\w+)/, other: /^\s*(?:for \(.*\) )?(?:test|it)(?:\.\w+)?\(\s*(?:(["'`])(.*?)\1)?/ };
const endOf = file => /\.(rs|py)$/.exec(file)?.[1] ?? "other";
const HAS_TEST = { rs: /^\s*#\[(tokio::)?test\b/m, py: /^\s+def test_/m, other: /^\s*(for \(.*\) )?(test|it)(\.\w+)?\(/m };
/** Whether this is a file of tests that needs a mark, and not one that helps others. */
export const hasTests = (file, text) => FILES.test(file) && text !== "" && (WHOLE.test(file) || HAS_TEST[endOf(file)].test(text));

const LOOKS_LIKE = /^\s*(?:\/\/|#|\*)[\/!*\s]*guards?\b/i, MARK = /^\s*(?:\/\/|#) Guards (nothing|([a-z]+(?:, [a-z]+)*): (\S.*))$/;
const QUIET = /^\s*($|\/\/|\/?\*|#)/;

/** What the marks in a file say: `all` for the file, or nothing if it has none, `tests` for single ones, and `wrong` for those that nobody would heed. */
export function guardsIn(file, text) {
  const lines = text.split("\n"), begins = lines.findIndex(line => !QUIET.test(line)), wrong = [], tests = [];
  let all;
  for (const [at, line] of lines.entries()) {
    if (!LOOKS_LIKE.test(line)) continue;
    const [, said, names, why] = MARK.exec(line) ?? [], words = names?.split(", ") ?? [];
    if (!said || words.some(one => !WORDS.includes(one)) || new Set(words).size < words.length) {
      wrong.push(`line ${at + 1} is no mark that scripts/guards.mjs knows: ${line.trim()}`);
      continue;
    }
    if (begins < 0 || at < begins) {
      if (all) wrong.push(`line ${at + 1} is a second mark for the whole file`);
      else all = { words, why };
      continue;
    }
    const next = lines.slice(at + 1).find(one => !QUIET.test(one)), found = TEST[endOf(file)].exec(next ?? "");
    if (!found || endOf(file) === "rs" && !HAS_TEST.rs.test(lines.slice(at).join("\n").split(next)[0])) wrong.push(`line ${at + 1} has a mark for one test and stands above none`);
    else if (said === "nothing") wrong.push(`line ${at + 1} says that one test guards nothing. Such a mark can only add something`);
    else tests.push({ name: found[2] ?? found[1] ?? "", words, why });
  }
  return { all, tests, wrong };
}

/** What a test guards, or nothing if it is no safety test. Without its name it is the whole file. */
export function whatGuards(file, text, name) {
  const { all, tests } = guardsIn(file, text), own = tests.filter(one => name === undefined || one.name === "" || /[$]\{/.test(one.name) || name.includes(one.name));
  if (!all) return { words: WORDS, why: "nobody has said yet what it guards" };
  const some = [all, ...own].filter(one => one.words.length > 0);
  return some.length === 0 ? undefined : { words: WORDS.filter(word => some.some(one => one.words.includes(word))), why: [...new Set(some.map(one => one.why))].join("; ") };
}

/** Every mark that nobody would heed, and every file of tests without one or at a place that nobody looks at. */
export function wrongGuards(root, files) {
  return files.flatMap((file) => {
    const text = readFileSync(join(root, file), "utf8");
    if (!hasTests(file, text)) {
      if (FILES.test(file) || !CODE.test(file)) return [];
      const unread = text.split("\n").filter(line => MARK.test(line)).map(line => `${file} has a mark that nobody reads there: ${line.trim()}`);
      return [...unread, ...(HAS_TEST[endOf(file)].test(text) && !INSIDE.test(file) ? [`${file} has tests, and scripts/guards.mjs does not know its place. Name it in FILES there`] : [])];
    }
    const { all, wrong } = guardsIn(file, text);
    return [...wrong.map(why => `${file}, ${why}`), ...(all ? [] : [`${file} does not say what it guards. At its top: ${file.endsWith(".py") ? "#" : "//"} Guards <${WORDS.join(", ")}>: <what>, or: Guards nothing`])];
  });
}

/** A whole run can retry Rust and page tests. A missing file or a Rust submodule whose mark lives elsewhere cannot clear a failure. */
export function guardsSomething(root, { file, name }) {
  if (!file || !FILES.test(file) || file.split("/").includes("..") || file.endsWith(".rs") && name?.includes("::")) return true;
  try {
    return Boolean(whatGuards(file, readFileSync(join(root, file), "utf8"), name));
  } catch {
    return true;
  }
}

export const SAFETY_FAILED = "Red: a safety test failed once";
