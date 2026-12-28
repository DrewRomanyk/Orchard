// Which tests are new or changed, so that `check.mjs` runs them several times. One that fails now and then is found
// where somebody still knows why it is as it is.
//
// A line that changed inside a test counts for that test, and any other for all tests of its file, except comments and
// imports. In code that is not only tests, a line outside of them counts for none.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { hasTest, inside } from "./on-a-mac.mjs";
import { modulesOf, TEST } from "./rust-files.mjs";

const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
const before = (root, since, file) => {
  try {
    return git(root, "show", `${since}:${file}`);
  } catch {
    return undefined;
  }
};

const PAGE_TEST = /^(\s*)test(\.(only|fixme|fail|slow))?\((?!\))/;
const FUNCTION = /^(\s*)(?:pub(?:\([^)]*\))? )?(?:async )?fn (\w+)/;

/** Each test with its first and last line. One ends at the next line that stands no deeper, as both formatters write it. */
function testsIn(file, text) {
  const lines = text.split("\n"), found = [];
  lines.forEach((line, at) => {
    const [, indent, name] = (file.endsWith(".rs") ? FUNCTION : PAGE_TEST).exec(line) ?? [];
    if (indent === undefined) return;
    let from = at;
    if (file.endsWith(".rs")) {
      while (/^\s*(#\[|\/\/)/.test(lines[from - 1] ?? "")) from--;
      if (!TEST.test(lines.slice(from, at).join("\n"))) return;
    }
    let to = at;
    if (!/(\}\);|\})$/.test(line)) do to++; while (to < lines.length - 1 && (lines[to].trim() === "" || lines[to].startsWith(indent + " ")));
    found.push({ from, to, line: at + 1, name });
  });
  return found;
}

/** The lines that say nothing about how a test runs. */
function quietIn(text) {
  const quiet = new Set();
  let isImport = false;
  text.split("\n").forEach((line, at) => {
    isImport ||= /^\s*(import|(pub )?use)\b/.test(line);
    if (isImport || /^\s*(\/\/.*)?$/.test(line)) quiet.add(at);
    if (/;\s*$/.test(line)) isImport = false;
  });
  return quiet;
}

/** The tests of a file that differ from the commit `since`: "all", or a list, which can be empty. `from` is where its tests begin. */
function changedIn(root, since, file, from = () => 0) {
  const text = readFileSync(join(root, file), "utf8"), old = before(root, since, file);
  if (old === undefined) return "all";
  const [was, is] = [old, text].map(text => ({ tests: testsIn(file, text), quiet: quietIn(text), from: from(text) }));
  const changed = new Set();
  let isAll = false;
  /** Whether each of these lines is in a test, or says nothing. */
  const look = (side, start, count, each = () => {}) => {
    for (let at = start; at < start + count; at++) {
      const test = side.tests.find(one => one.from <= at && at <= one.to);
      if (test) each(test);
      else if (at >= side.from && !side.quiet.has(at)) isAll = true;
    }
  };
  for (const [, a, b = "1", c, d = "1"] of git(root, "diff", "--unified=0", "--no-ext-diff", "--no-color", since, "--", file).matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    look(was, a - 1, Number(b));
    look(is, c - 1, Number(d), test => changed.add(test));
    // Where only something is gone, git names the line above.
    if (d === "0") is.tests.filter(one => one.from <= c - 1 && c - 1 < one.to).forEach(one => changed.add(one));
  }
  return isAll ? "all" : [...changed];
}

/** What `rust-tests.mjs --only` needs for the tests of Rust in a file that differ from `since`. */
export function changedRustTests(root, packages, since, file) {
  if (!file.endsWith(".rs") || !existsSync(join(root, file))) return [];
  const text = readFileSync(join(root, file), "utf8");
  if (!TEST.test(text)) return [];
  return packages.flatMap(one => one.targets).filter(hasTest).flatMap((target) => {
    const place = modulesOf(root, target.src_path).get(file);
    if (!place) return [];
    const isOnlyTests = target.kind[0] === "test" || /cfg\(test\)/.test(place.gates);
    const start = (text) => {
      const at = /^#\[cfg\(test\)\]\s*mod \w+ \{/m.exec(text)?.index;
      return isOnlyTests ? 0 : at === undefined ? Infinity : text.slice(0, at).split("\n").length - 1;
    };
    const source = relative(root, target.src_path), module = place.module && place.module + "::";
    const changed = changedIn(root, since, file, start);
    if (changed === "all") return [`${source} ${module}*`];
    const lines = text.split("\n");
    return changed.map(({ line, name }) => `${source} ${module}${inside(text, lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0))}${name}`);
  });
}

/** The same for Playwright, as places in a file of web/tests. */
export function changedPageTests(root, since, file) {
  if (!/^web\/tests\/.*\.spec\.ts$/.test(file) || !existsSync(join(root, file))) return [];
  const changed = changedIn(root, since, file), place = file.slice("web/".length);
  return changed === "all" ? [place] : changed.map(({ line }) => `${place}:${line}`);
}

/** The name that the tests of a part of the page have, such as hand-over.spec.ts for HandOver.tsx. */
export const nameOfPage = (file) => {
  const name = /^web\/src\/.*?([A-Z]\w*)\.tsx$/.exec(file)?.[1];
  return name && name.replaceAll(/(?<!^)([A-Z])/g, "-$1").toLowerCase() + ".spec.ts";
};
/** The page tests with the name of a changed part of the page. */
export const testsOfPages = (root, files) => [...new Set(files.map(nameOfPage).filter(Boolean).map(name => join("web/tests/browser", name)))]
  .filter(file => existsSync(join(root, file)));

/**
 * The files that no pull request in a joint commit has as they are there: whoever joined them changed them, or several
 * did. The tests in all others were repeated by the pull request that brought them.
 */
export function changedByJoining(root, since, files) {
  const heads = git(root, "log", "--first-parent", "--merges", "--format=%P", `${since}..HEAD`).split("\n").filter(Boolean).map(line => line.split(" ")[1]);
  const at = (commit, file) => git(root, "ls-tree", commit, "--", file);
  return files.filter(file => !heads.some(head => at(head, file) === at("HEAD", file)));
}
