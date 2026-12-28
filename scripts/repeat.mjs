// Which tests are new or changed, so that `check.mjs` runs them several times. One that fails now and then is found
// where somebody still knows why it is as it is.
//
// A test counts if something in its file that decides how it runs is different: its own lines, a loop or a group around
// it, a function or a value that it names, or what stands there for all tests of the file. Comments and imports between
// the tests do not. Inside of one every line counts, because a program in another language can stand there.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { hasTest, inside } from "./on-a-mac.mjs";
import { modulesOf, TEST } from "./rust-files.mjs";

const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
/** What does not change is asked once, because a joint commit has dozens of heads and hundreds of files. */
const known = new Map();
const once = (key, ask) => known.get(key) ?? known.set(key, ask()).get(key);
/** The ID of what stands in each file of a commit, which has to be its whole ID. */
const treeOf = (root, commit) => once(commit, () => new Map(git(root, "ls-tree", "-r", "-z", commit).split("\0").filter(Boolean).map(line => [line.slice(line.indexOf("\t") + 1), line.split(/[ \t]/)[2]])));
/** What stood in a file at these commits, each text once. */
const textsAt = (root, commits, file) => [...new Set(commits.map(commit => treeOf(root, commit).get(file)).filter(Boolean))].map(id => once(id, () => git(root, "cat-file", "blob", id)));

const PAGE_TEST = /^(\s*)test(\.(only|fixme|fail|slow))?\((?!\))/;
const FUNCTION = /^(\s*)(?:pub(?:\([^)]*\))? )?(?:async )?fn (\w+)/;

const RUST_TEXT = /\/\/.*|\/\*[\s\S]*?\*\/|'(?:\\[^\n]+?|[^'\\])'|(?<!\w)b?r(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\])*"/g;
const CODE = /\/\/.*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|(?<=(?:^|[(,=:[!&|?{};>]|\breturn)\s*)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/|[`{}]/g;
const TEMPLATE = /\\[\s\S]|`|\$\{/g;

/** Where the texts of a file stand that can go over several lines, from the first quote to the last. */
function* textsIn(file, text) {
  if (file.endsWith(".rs")) {
    for (const { 0: found, index } of text.matchAll(RUST_TEXT)) if (/^b?r?#*"/.test(found)) yield [index, index + found.length];
    return;
  }
  // A template can have code inside, and that another template.
  const open = [];
  for (let at = 0, begin; ;) {
    const next = open.at(-1) === "`" ? TEMPLATE : CODE;
    next.lastIndex = at;
    const [found] = next.exec(text) ?? [];
    if (found === undefined) return;
    at = next.lastIndex;
    if (next === CODE && found === "}") open.pop();
    else if (next === TEMPLATE && found === "`") {
      open.pop();
      if (!open.includes("`")) yield [begin, at];
    } else if (found === "`" || found === "{" || found === "${") {
      if (found === "`" && !open.includes("`")) begin = at;
      open.push(found);
    }
  }
}

const DEEP = " ".repeat(1000) + "text";
/** The lines of a file, where one that begins inside a text stands deeper than all code. It can look like anything, such as the end of the test that it belongs to. */
const linesOf = (file, text) => once(`${file} ${text}`, () => {
  const lines = text.split("\n"), begins = [0];
  for (const line of lines) begins.push(begins.at(-1) + line.length + 1);
  let at = 0;
  for (const [from, to] of textsIn(file, text)) {
    while (begins[at] <= from) at++;
    for (; begins[at] < to; at++) lines[at] = DEEP;
  }
  return lines;
});

const indentOf = line => /^\s*/.exec(line)[0].length;
/** The last line of what begins at this one: all that stands deeper, and the bracket that closes it. */
function endOf(lines, at) {
  const indent = indentOf(lines[at]);
  let to = at;
  while (to < lines.length - 1 && (lines[to + 1].trim() === "" || indentOf(lines[to + 1]) > indent)) to++;
  if (to > at && /^\s*[)\]}]/.test(lines[to + 1] ?? "") && indentOf(lines[to + 1]) === indent) return to + 1;
  while (lines[to].trim() === "") to--;
  return to;
}

/** Each test with its first and last line. One ends at the next line that stands no deeper, as both formatters write it. */
function testsIn(file, text) {
  const lines = linesOf(file, text), found = [];
  lines.forEach((line, at) => {
    const [, indent, name] = (file.endsWith(".rs") ? FUNCTION : PAGE_TEST).exec(line) ?? [];
    if (indent === undefined) return;
    let from = at;
    if (file.endsWith(".rs")) {
      while (/^\s*(#\[|\/\/)/.test(lines[from - 1] ?? "")) from--;
      if (!TEST.test(lines.slice(from, at).join("\n"))) return;
    }
    found.push({ from, to: endOf(lines, at), line: at + 1, name });
  });
  return found;
}

/** Only tests compile what stands behind this, also if it asks for a system too. */
const OF_TESTS = String.raw`cfg\((?:test|all\((?![^\]]*not\(test)[^\]]*\btest\b[^\]]*\))\)`;
const FOR_TESTS = new RegExp(String.raw`^#\[${OF_TESTS}\]$`);
const TEST_MODULE = new RegExp(String.raw`^#\[${OF_TESTS}\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))? )?mod \w+ \{`, "m");

const NAMED = { rs: /^(\s*)(?:pub(?:\([^)]*\))? )?(?:(?:const )?(?:async )?fn|const|static) (\w+)/, ts: /^()(?:export )?(?:(?:async )?function\*?|const|let) (\w+)/ };
/** Whether a declaration of the page has more than its first name: a comma that stands in no text and no bracket. */
function hasMore(file, said) {
  let code = said;
  for (const [from, to] of [...textsIn(file, said)].reverse()) code = code.slice(0, from) + code.slice(to);
  code = code.replace(CODE, found => found.length > 1 ? " " : found);
  for (let before; before !== code;) [before, code] = [code, code.replace(/\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}|(?<=\w)<[^<>]*>/g, " ")];
  return code.includes(",");
}

/** The lines around this one that open a block it stands in, such as a loop or a group of tests. */
function above(lines, at) {
  const found = [];
  for (let depth = indentOf(lines[at]), up = at - 1; up >= 0 && depth > 0; up--) {
    if (lines[up].trim() === "" || indentOf(lines[up]) >= depth) continue;
    depth = indentOf(lines[up]);
    found.push(up);
  }
  return found;
}

/** The functions and values of a file that its tests can name. One with a second name is none, because each of them would need the rest. What stands in a type or a block of Rust is none, because it can be used without its name. */
function namesIn(file, lines, written) {
  const isRust = file.endsWith(".rs"), found = [];
  lines.forEach((line, at) => {
    const [, , name] = NAMED[isRust ? "rs" : "ts"].exec(line) ?? [];
    if (name === undefined || above(lines, at).some(up => !/^\s*(pub(\([^)]*\))? )?mod \w+ \{$/.test(lines[up]))) return;
    const to = endOf(lines, at);
    if (isRust || !hasMore(file, written.slice(at, to + 1).join("\n"))) found.push({ from: at, to, name });
  });
  return found;
}

/** The lines between the tests that say nothing about how one runs. An import of the page stands above all else, because further down it can be text. */
function quietIn(file, lines) {
  const quiet = new Set(), IMPORT = file.endsWith(".rs") ? /^\s*(pub(\([^)]*\))? )?use [\w:{]/ : /^import\b[^(]/;
  let isImport = false, isAbove = true;
  lines.forEach((line, at) => {
    isImport ||= isAbove && IMPORT.test(line);
    if (isImport || /^\s*(\/\/.*)?$/.test(line)) quiet.add(at);
    else if (!file.endsWith(".rs")) isAbove = false;
    if (/;\s*(\/\/.*)?$/.test(line)) isImport = false;
  });
  return quiet;
}

/**
 * Each test with all in its file that decides how it runs: its own lines, the loops and groups around it, the functions
 * and values that it names, also through another one, and what stands there for all of them, such as a `beforeEach`.
 * `from` is where the tests of the file begin. Above it only a function or value counts that is marked as theirs.
 */
function bodiesIn(file, text, from) {
  const lines = linesOf(file, text), written = text.split("\n"), quiet = quietIn(file, lines), start = from(text), covered = new Set();
  const tests = testsIn(file, text), named = namesIn(file, lines, written).filter(one => (one.from >= start || FOR_TESTS.test(lines[one.from - 1])) && !tests.some(test => test.from <= one.from && one.from <= test.to));
  const cover = (from, to) => { for (let at = from; at <= to; at++) covered.add(at); };
  // How deep a line stands counts too, from the first one on, because it is what a program of Python does. In a text all does.
  const said = (from, to) => written.slice(from, to + 1).flatMap((line, at) => lines[from + at] === DEEP ? [line] : line.trim() === "" ? [] : [`${indentOf(line) - indentOf(written[from])} ${line.trimStart()}`]).join("\n");
  for (const { from, to } of [...tests, ...named]) cover(from, to);
  const around = tests.map(one => above(lines, one.line - 1));
  for (const at of around.flat()) cover(at, at);
  const forAll = written.filter((_, at) => !(at < start || covered.has(at) || quiet.has(at) || /^\s*[)\]}]+[;,]?$/.test(lines[at]))).join("\n");
  return tests.map((one, at) => {
    const parts = [said(one.from, one.to), ...around[at].map(line => said(line, line)), forAll], used = new Set();
    // The list grows on the way, so it also has what those name.
    for (const part of parts) {
      for (const other of named) {
        if (used.has(other) || !new RegExp(`(?<![\\w$])${other.name.replaceAll("$", "\\$")}(?![\\w$])`).test(part)) continue;
        used.add(other);
        parts.push(said(other.from, other.to));
      }
    }
    return { ...one, body: parts.join("\n\n") };
  });
}

/**
 * The tests of a file that stand there in another way than at each of these commits: "all", or a list, which can be empty.
 * One that is as it was at one of them ran there.
 */
function changedIn(root, commits, file, from = () => 0) {
  const text = readFileSync(join(root, file), "utf8"), old = textsAt(root, commits, file);
  if (old.includes(text)) return [];
  const known = new Set(old.flatMap(text => bodiesIn(file, text, from)).map(one => one.body)), tests = bodiesIn(file, text, from);
  const changed = tests.filter(one => !known.has(one.body));
  return changed.length === tests.length && tests.length !== 1 ? "all" : changed;
}

/** What `rust-tests.mjs --only` needs for the tests of Rust in a file that differ from each of these commits. */
export function changedRustTests(root, packages, commits, file) {
  if (!file.endsWith(".rs") || !existsSync(join(root, file))) return [];
  const text = readFileSync(join(root, file), "utf8");
  if (!TEST.test(text)) return [];
  return packages.flatMap(one => one.targets).filter(hasTest).flatMap((target) => {
    const place = modulesOf(root, target.src_path).get(file);
    if (!place) return [];
    const isOnlyTests = target.kind[0] === "test" || new RegExp(OF_TESTS).test(place.gates);
    const start = (text) => {
      const at = TEST_MODULE.exec(text)?.index;
      // Without such a module they stand at the end of the file.
      return isOnlyTests ? 0 : at === undefined ? testsIn(file, text)[0]?.from ?? Infinity : text.slice(0, at).split("\n").length - 1;
    };
    const source = relative(root, target.src_path), module = place.module && place.module + "::";
    const changed = changedIn(root, commits, file, start);
    if (changed === "all") return [`${source} ${module}*`];
    const lines = text.split("\n");
    return changed.map(({ line, name }) => `${source} ${module}${inside(text, lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0))}${name}`);
  });
}

/** The same for Playwright, as places in a file of web/tests. */
export function changedPageTests(root, commits, file) {
  if (!/^web\/tests\/.*\.spec\.ts$/.test(file) || !existsSync(join(root, file))) return [];
  const changed = changedIn(root, commits, file), place = file.slice("web/".length);
  return changed === "all" ? [place] : changed.map(({ line }) => `${place}:${line}`);
}

/** How many tests these places of a file are. One in a loop counts once, and a place without a line or a name is all of them. */
const count = (root, file, places) => places.some(one => /\*$|\.ts$/.test(one)) ? testsIn(file, readFileSync(join(root, file), "utf8")).length : places.length;

/** So many tests that no pull request ran several times itself does a joint check repeat, which takes it some five minutes. */
export const MOST_REPEATED = 40;
/**
 * What a joint check repeats: each test that only the joining made what it is, and as many as fit into `MOST_REPEATED`
 * of those that a pull request brings without a good check of its own. `proven` has the heads that had one. `missed`
 * counts the tests of a file that nobody has repeated.
 */
export function repeatsOfJoining(root, packages, since, proven, files) {
  const heads = joinedHeads(root, since), good = heads.filter(head => proven.includes(head));
  const find = (commits, file) => ({ rust: changedRustTests(root, packages, commits, file), page: changedPageTests(root, commits, file) });
  const size = (file, { rust, page }) => count(root, file, [...rust, ...page]);
  const some = differFrom(root, [since, ...good], files).map((file) => {
    const all = find([since, ...good], file), joined = find([since, ...heads], file);
    return { file, all, joined, more: size(file, all) - size(file, joined) };
  });
  let left = MOST_REPEATED;
  return some.toSorted((a, b) => a.more - b.more).map(({ file, all, joined, more }) => {
    const fits = more <= left;
    if (fits) left -= more;
    return { file, ...(fits ? all : joined), missed: fits ? 0 : more };
  }).filter(({ rust, page, missed }) => rust.length + page.length + missed > 0);
}

/** The name that the tests of a part of the page have, such as hand-over.spec.ts for HandOver.tsx. */
const nameOfPage = (file) => {
  const name = /^web\/src\/.*?([A-Z]\w*)\.tsx$/.exec(file)?.[1];
  return name && name.replaceAll(/(?<!^)([A-Z])/g, "-$1").toLowerCase() + ".spec.ts";
};
/** The page tests with the name of a changed part of the page. */
export const testsOfPages = (root, files) => [...new Set(files.map(nameOfPage).filter(Boolean).map(name => join("web/tests/browser", name)))]
  .filter(file => existsSync(join(root, file)));

/** The merges into this branch since `since`, by the head that each brought: the pull requests of a joint commit. */
const joinedHeads = (root, since) => git(root, "log", "--first-parent", "--merges", "--format=%P", `${since}..HEAD`).split("\n").filter(Boolean).map(line => line.split(" ")[1]);

/** Which of these files is at none of these commits as it is here. The tests of the others ran there. */
function differFrom(root, commits, files) {
  const trees = commits.map(commit => treeOf(root, commit)), here = treeOf(root, git(root, "rev-parse", "HEAD").trim());
  return files.filter(file => !here.has(file) || !trees.some(tree => tree.get(file) === here.get(file)));
}
