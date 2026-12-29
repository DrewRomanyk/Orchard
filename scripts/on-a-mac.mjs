// Which tests run on a Mac too. Linux runs all of them, and a Mac only those that can differ there. Each says so itself:
//
//   #![cfg_attr(on_a_mac_too, doc = "Why")]   at the top of a file of Rust: all tests in it and in its modules
//   #[cfg_attr(on_a_mac_too, doc = "Why")]    above one test of Rust
//   tag: "@mac"                               at a test of Playwright, or for all in web/playwright*.config.ts
//   , also on a Mac                           at the end of the name of a test in check.test.mjs or merge.test.mjs
//
// Nothing sets `on_a_mac_too`, so it changes no program, and the compiler refuses another spelling.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { modulesOf, TEST } from "./rust-files.mjs";

/** The mark of the scripts' tests, which stands in their names, because that is all that Node can choose by. */
export const ALSO_ON_A_MAC = /, also on a Mac$/;

const MARK = /^[ \t]*#(!?)\[cfg_attr\(\s*on_a_mac_too,\s*doc = "[^"\n]*\w[^"\n]*"\s*,?\s*\)\]/gm;
/** The attributes and comments above a function, and its name. */
const FUNCTION = /^[ \t]*((?:#\[[^\]]*\]\s*|\/\/[^\n]*\n\s*)+)(?:pub(?:\([^)]*\))? )?(?:const )?(?:async )?fn (\w+)/gm;
const EVERY_TEST = new RegExp(TEST.source, "gm");
const SPELLED = ["on_a_mac_too", "test", "unix", "windows", "debug_assertions"];

/** Every way in which Rust can ask what it runs on. */
const SYSTEM = /\btarget_(os|vendor|family|env|abi|arch)\b|\bconsts::(OS|FAMILY|ARCH)\b/;
const LINUX = String.raw`cfg\((?:target_os = "linux"|all\(test, target_os = "linux"\))\)`;
const ONLY_LINUX = new RegExp(String.raw`^#!\[${LINUX}\]`, "m");
/** Whole items that only Linux compiles. An indented one is a part of a function that a Mac has too. */
const ITEMS_OF_LINUX = new RegExp(String.raw`^#\[${LINUX}\]`, "gm");
const isOfLinux = ({ gates }) => new RegExp(String.raw`#\[${LINUX}\]`).test(gates);

/** Whether a Mac does something else with this code of Rust, or also compiles it if Linux does not. */
const differs = (text) => !ONLY_LINUX.test(text) && SYSTEM.test(text.replaceAll(ITEMS_OF_LINUX, ""));
const asksForSystem = /\bprocess\.platform\b|\bsys\.platform\b|\bplatform\.system\b|\bos\.uname\b|\buname\b/;

const textOf = (root, file) => existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : "";
export const hasTest = ({ kind }) => ["lib", "bin", "test"].includes(kind[0]);

/** Where the function at `at` stands inside the modules with a body, such as `tests::`. */
export function inside(text, at) {
  const above = text.slice(0, at).split("\n").slice(0, -1);
  let indent = /^[ \t]*/.exec(text.slice(at))[0].length, path = "";
  for (let line = above.length - 1; line >= 0 && indent > 0; line--) {
    const [, before, name] = /^([ \t]*)(?:pub(?:\([^)]*\))? )?mod (\w+) \{$/.exec(above[line]) ?? [];
    if (name === undefined || before.length >= indent || above.slice(line).includes(before + "}")) continue;
    [indent, path] = [before.length, `${name}::${path}`];
  }
  return path;
}

/** What the marks in a file say: whether it is all of it, which tests, and which marks nobody would heed. */
export function marksIn(text) {
  const wrong = [], tests = [];
  const marks = [...text.matchAll(MARK)];
  if (marks.length !== text.split("on_a_mac_too").length - 1) wrong.push("has a mark that is not written as scripts/on-a-mac.mjs says");
  for (const [, name] of text.matchAll(/cfg_attr\(\s*(\w+)\s*,/g)) if (!SPELLED.includes(name)) wrong.push(`has the unknown mark ${name}`);
  let whole = false;
  const above = [...text.matchAll(FUNCTION)].map(found => ({ at: found.index, all: found[0], attributes: found[1], name: found[2] }));
  for (const mark of marks) {
    if (mark[1]) {
      const before = text.slice(0, mark.index).replaceAll(/^\s*(\/\/.*|#!\[[^\]]*\])$/gm, "").trim();
      if (before === "") whole = true;
      else wrong.push("has a mark for a whole file that does not stand at its top");
      continue;
    }
    const one = above.find(({ at, all }) => at <= mark.index && mark.index < at + all.length);
    if (!one || !TEST.test(one.attributes)) wrong.push("has a mark for one test that stands above none");
    else if (one.attributes.includes("#[ignore")) wrong.push(`has a mark at ${one.name}, which never runs by itself`);
    else tests.push(inside(text, one.at) + one.name);
  }
  return { whole, tests, wrong };
}

/** Says for the name of each test in a program, by its first file, whether it is marked. `missing` has the marks that fit none of `names`. */
export function chosenOf(root, start) {
  const wholes = [], ones = [];
  for (const [file, { module, gates }] of modulesOf(root, start)) {
    const { whole, tests } = marksIn(textOf(root, file));
    const before = module && module + "::";
    if (isOfLinux({ gates })) continue;
    if (whole) wholes.push({ file, before });
    ones.push(...tests.map(name => ({ file, name: before + name })));
  }
  return {
    isAny: wholes.length + ones.length > 0,
    has: name => wholes.some(one => name.startsWith(one.before)) || ones.some(one => one.name === name),
    missing: names => [
      ...wholes.filter(one => !names.some(name => name.startsWith(one.before))).map(one => one.file),
      ...ones.filter(one => !names.includes(one.name)).map(one => `${one.file}, ${one.name}`),
    ],
  };
}

/** Each program with a marked test. */
export const markedPrograms = (root, packages) => packages.flatMap(({ name, targets }) => targets
  .filter(target => hasTest(target) && chosenOf(root, target.src_path).isAny)
  .map(target => ({ crate: name, target: target.name, kind: target.kind[0] })));

/** What cargo has to be told to build them. */
export const buildOf = (programs) => [
  ...(programs.some(one => one.kind === "lib") ? ["--lib"] : []), ...(programs.some(one => one.kind === "bin") ? ["--bins"] : []),
  ...programs.filter(one => one.kind === "test").flatMap(one => ["--test", one.target]),
];

/** How many tests each program has without a mark. One that a macro makes many of counts once. */
export function unmarked(root, packages) {
  return packages.flatMap(({ targets }) => targets.filter(hasTest).map(({ name, src_path }) => {
    const files = [...modulesOf(root, src_path)].map(([file, { chain }]) => {
      if (chain.some(one => marksIn(textOf(root, one)).whole)) return 0;
      const text = textOf(root, file), run = [...text.matchAll(FUNCTION)].filter(([, above]) => TEST.test(above) && !above.includes("#[ignore"));
      return run.length - marksIn(text).tests.length;
    });
    return { name, count: files.reduce((all, one) => all + one, 0) };
  })).filter(one => one.count > 0);
}

const CONFIGS = { browser: "playwright.config.ts", host: "playwright.host.config.ts", panel: "playwright.panel.config.ts" };
const pageFiles = (root, name) => [
  join("web", CONFIGS[name]),
  ...(existsSync(join(root, "web/tests", name)) ? readdirSync(join(root, "web/tests", name), { recursive: true }) : [])
    .filter(file => file.endsWith(".ts")).map(file => join("web/tests", name, file)),
];
const TAG = /\btag["']?\s*:\s*(\[[^\]]*\]|[^,}\n]+)/g;
const hasTag = (text) => [...text.matchAll(TAG)].some(([, value]) => value.includes('"@mac"'));

/** Which runs of the page's tests have one with the tag: `browser`, `host` or `panel`. */
export const taggedRuns = (root) => Object.keys(CONFIGS).filter(name => pageFiles(root, name).some(file => hasTag(textOf(root, file))));

/** Whether whoever changes this file has to try it on a Mac. `texts` has what stands in it, and what stood there before. */
export function needsAMac(root, packages, file, texts = [textOf(root, file)]) {
  // The settings of the panel, which a Mac plays in Safari's engine, are made of these.
  if (/^web\/playwright(\.host)?\.config\.ts$/.test(file)) return true;
  if (!file.endsWith(".rs")) return /\.(mjs|js|ts|tsx|py|sh)$/.test(file) && texts.some(text => asksForSystem.test(text) || hasTag(text));
  if (texts.some(text => differs(text) || text.includes("on_a_mac_too"))) return true;
  const places = packages.flatMap(one => one.targets).map(one => modulesOf(root, one.src_path).get(file)).filter(Boolean);
  return places.some(one => SYSTEM.test(one.gates) && !isOfLinux(one));
}

/** Every mark that would be ignored, and every test that would run nowhere without one. */
export function wrongMarks(root, packages, rustFiles) {
  const wrong = [], programs = packages.flatMap(one => one.targets).filter(hasTest).map(one => modulesOf(root, one.src_path));
  for (const file of rustFiles) {
    const text = textOf(root, file), marks = marksIn(text);
    wrong.push(...marks.wrong.map(why => `${file} ${why}`));
    const its = programs.filter(files => files.has(file));
    if (marks.whole || marks.tests.length > 0) {
      const below = its.flatMap(files => [...files].filter(([, { chain }]) => chain.includes(file)).map(([name]) => name));
      if (!below.some(name => TEST.test(textOf(root, name)))) wrong.push(`${file} has a mark, and no test belongs to it`);
      if (ONLY_LINUX.test(text) || its.length > 0 && its.every(files => isOfLinux(files.get(file)))) wrong.push(`${file} has a mark, and only Linux compiles it`);
    }
    const run = (text.match(EVERY_TEST)?.length ?? 0) - (text.match(/^\s*#\[ignore/gm)?.length ?? 0);
    const isLeftOut = its.some((files) => {
      const { chain, gates } = files.get(file);
      return (differs(text) || SYSTEM.test(gates)) && !isOfLinux({ gates }) && !chain.some(one => marksIn(textOf(root, one)).whole);
    });
    if (run > 0 && isLeftOut) wrong.push(`${file} has tests and code that differs by system, so it needs the mark for a whole file`);
  }
  for (const name of Object.keys(CONFIGS)) {
    for (const file of pageFiles(root, name)) {
      const text = textOf(root, file);
      const tags = [...text.matchAll(TAG)].map(([, value]) => value);
      // Such as one in a constant, where nobody would look for it.
      const words = (some) => some.match(/["'`]@[\w-]+["'`]/g)?.length ?? 0;
      if (words(text) !== words(tags.join("\n"))) wrong.push(`${file} has a tag that does not stand at its test. Write tag: "@mac" there`);
      for (const value of tags) {
        if (value.includes("@") ? !/^(\["@mac"\]|"@mac")$/.test(value.trim()) : !/^".*"$/.test(value.trim())) wrong.push(`${file} has the unknown tag ${value.trim()}`);
      }
      // Playwright takes such a word for a tag too.
      if (/\btest(\.\w+)*\(\s*["'`](?:[^"'`\n]* )?@\w/.test(text)) wrong.push(`${file} has a tag in the name of a test. It belongs into tag: "@mac"`);
      if (text.includes("Desktop Safari") && !hasTag(text)) wrong.push(`${file} runs Safari's engine, which may start only on a Mac, so it needs tag: "@mac"`);
    }
  }
  return wrong;
}
