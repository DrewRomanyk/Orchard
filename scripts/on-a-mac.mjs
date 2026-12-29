// Which tests run on a Mac too. Linux runs all of them, and a Mac only those that can differ there. Each says so itself:
//
//   #[cfg_attr(on_a_mac_too, doc = "Why")]    above one test of Rust
//   #![cfg_attr(on_a_mac_too, doc = "Why")]   at the top of a file of Rust, if nearly every test in it and in its modules needs it
//   tag: "@mac"                               at a test of Playwright, or for all in web/playwright*.config.ts
//   , also on a Mac                           at the end of the name of a test in check.test.mjs or merge.test.mjs
//
// Nothing sets `on_a_mac_too`, so it changes no program, and the compiler refuses another spelling. What a marked test
// reaches is for a review: `wrongMarks` sees only whether one stands beside the code that differs.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { modulesOf, TEST, topOf } from "./rust-files.mjs";

/** The mark of the scripts' tests, which stands in their names, because that is all that Node can choose by. */
export const ALSO_ON_A_MAC = /, also on a Mac$/;

const MARK = /^[ \t]*#(!?)\[cfg_attr\(\s*on_a_mac_too,\s*doc = "[^"\n]*\w[^"\n]*"\s*,?\s*\)\]/gm;
/** Attributes over any number of lines, and comments. */
const ABOVE = String.raw`(?:#\[(?:"(?:[^"\\]|\\[^])*"|[^"\]])*\]\s*|\/\/[^\n]*\n\s*)`;
/** The attributes and comments above a function, and its name. */
const FUNCTION = new RegExp(String.raw`^[ \t]*(${ABOVE}+)(?:pub(?:\([^)]*\))? )?(?:const )?(?:async )?fn (\w+)`, "gm");
/** The same above a module with a body. */
const MODULE = new RegExp(String.raw`^[ \t]*(${ABOVE}*)(?:pub(?:\([^)]*\))? )?mod (\w+) \{$`, "gm");
/** A macro, and each place that uses one, with what stands above. */
const MACRO = /^([ \t]*)macro_rules! (\w+) \{$[^]*?^\1\}/gm;
const USE = new RegExp(String.raw`^[ \t]*(${ABOVE}*)(\w+)! ?[{(\[]`, "gm");
const SPELLED = ["on_a_mac_too", "test", "unix", "windows", "debug_assertions"];

/** Every way in which Rust can ask what it runs on. */
const SYSTEM = /\btarget_(os|vendor|family|env|abi|arch)\b|\bconsts::(OS|FAMILY|ARCH)\b/;
/** What the condition of a `cfg` may be on Linux, whose computers all have this processor, and on a Mac. What this does not know may be either. */
function holds(condition, on) {
  const words = condition.replaceAll(/\/\/.*$/gm, "").match(/"[^"]*"|\w+|[(),=]/g) ?? [];
  const known = {
    unix: () => true, windows: () => false, test: () => true, target_family: value => value === "unix", target_os: value => value === on,
    target_arch: value => on === "linux" ? value === "x86_64" : undefined, target_env: value => value === (on === "linux" ? "gnu" : ""),
    target_vendor: value => on === "macos" ? value === "apple" : value === "apple" ? false : undefined,
  };
  const read = () => {
    const word = words.shift();
    if (words[0] === "(") {
      const its = [];
      for (words.shift(); words.length > 0 && words[0] !== ")";) words[0] === "," ? words.shift() : its.push(read());
      words.shift();
      if (word === "not") return its[0] === undefined ? undefined : !its[0];
      const decides = word === "any";
      return its.includes(decides) ? decides : its.includes(undefined) ? undefined : !decides;
    }
    const value = words[0] === "=" ? words.splice(0, 2)[1].slice(1, -1) : undefined;
    return Object.hasOwn(known, word) ? known[word](value) : undefined;
  };
  return read();
}
const GATE = /#!?\[\s*cfg\(([^\]]*)\)\s*\]/g;
const withoutComments = (text) => text.replaceAll(/^[ \t]*\/\/.*$/gm, "");
const conditions = (gates) => [...withoutComments(gates).matchAll(GATE)].map(([, condition]) => condition);
/** Whether a system never compiles what these attributes stand above. */
const leavesOut = (gates, on) => conditions(gates).some(one => holds(one, on) === false);
const isOfLinux = ({ gates }) => leavesOut(gates, "macos");
/** Whether this condition may say one thing on Linux and another on a Mac. */
const tellsApart = (condition) => SYSTEM.test(condition) && (holds(condition, "macos") === undefined || holds(condition, "macos") !== holds(condition, "linux"));
const tellApart = (gates) => conditions(gates).some(tellsApart);

/** Code that differs on a Mac beside tests of which none does, and a marked test elsewhere that reaches it or shows that a Mac does without. */
const PROVED_BY = {
  "crates/host/src/orchard/previews.rs": ["journeys/try-a-result.rs", "tries::another_program_on_its_port_ends_it"],
  "crates/runner/src/run.rs": ["crates/runner/tests/process.rs", "a_hanging_agent_that_ignores_signals_is_forced"],
  "crates/runner/src/way_out.rs": ["journeys/paid-by-use.rs", "the_page_says_whether_a_tool_is_held_to_its_gateway"],
};

/** Whether a Mac does something else with this code of Rust, or also compiles it if Linux does not. */
const differs = (text) => !isOfLinux({ gates: topOf(text) }) && SYSTEM.test(withoutComments(text).replaceAll(GATE, (gate, condition, at, all) => {
  // An indented one that leaves out a Mac is a part of a function that a Mac has too, unless a test follows.
  const isWhole = all[at - 1] === "\n" || at === 0 || /^\s*#\[(?:tokio::)?test\b/.test(all.slice(at + gate.length));
  return !tellsApart(condition) || holds(condition, "macos") === false && isWhole ? "" : gate;
}));
const asksForSystem = /\bprocess\.platform\b|\bsys\.platform\b|\bplatform\.system\b|\bos\.uname\b|\buname\b/;

const textOf = (root, file) => existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : "";
export const hasTest = ({ kind }) => ["lib", "bin", "test"].includes(kind[0]);

/** Attributes and comments right after the first bracket of a module, about all of it. */
const INNER = /^(?:\s*(?:#!\[[^\]]*\]|\/\/[^\n]*))*/;
const indentOf = (found) => /^[ \t]*/.exec(found)[0];
/** Up to where something reaches that begins like this at `from`, as rustfmt writes it. */
const endOf = (text, from, indent) => {
  const line = text.slice(from).split("\n", 1)[0];
  const to = line.endsWith("}") ? from + line.length : text.indexOf(`\n${indent}}`, from);
  return to < 0 ? text.length : to;
};

/** The modules with a body around what stands at `at`, from the outside, each with the attributes above it and at its top. */
const around = (text, at) => [...text.matchAll(MODULE)]
  .filter(found => found.index < at && at < endOf(text, found.index + found[0].length, indentOf(found[0])))
  .map(({ 0: all, 1: above, 2: name, index }) => ({ name, gates: `${above}\n${INNER.exec(text.slice(index + all.length))[0]}` }));

/** Where the function at `at` stands inside those modules, such as `tests::`. */
export const inside = (text, at) => around(text, at).map(({ name }) => `${name}::`).join("");

/** Each test that runs by itself, with every attribute that decides where, and what stands in it. */
const testsOf = (text) => [...text.matchAll(FUNCTION)].filter(([, above]) => TEST.test(above) && !above.includes("#[ignore")).map((found) => {
  const from = found.index + found[0].length;
  const gates = [...around(text, found.index).map(one => one.gates), found[1]].join("\n");
  return { name: inside(text, found.index) + found[2], gates, marked: found[1].includes("on_a_mac_too"), body: withoutComments(text.slice(from, endOf(text, from, indentOf(found[0])))) };
});

const makeTests = (text) => [...text.matchAll(MACRO)].filter(([body]) => TEST.test(body)).map(([body, , name]) => ({ name, asks: SYSTEM.test(withoutComments(body)) }));
/** The macros here that make tests which ask for the system, and those that make them where Linux has none. Nobody sees the names of such tests. `makers` has the macros of all files. */
const macrosOf = (text, inherited, makers) => {
  const uses = [...text.matchAll(USE)].map(use => ({ name: use[2], gates: [inherited, topOf(text), use[1], ...around(text, use.index).map(one => one.gates)].join("\n") }));
  // One that is used elsewhere can be used on a Mac.
  const asking = makeTests(text).filter(({ name, asks }) => asks && (!uses.some(use => use.name === name) || uses.some(use => use.name === name && !isOfLinux(use))));
  const apart = uses.filter(use => makers.has(use.name) && !isOfLinux(use) && leavesOut(use.gates, "linux"));
  return new Set([...asking, ...apart].map(({ name }) => name));
};

/** What stands in each `cfg_attr` after its condition. */
const conditional = (text) => [...text.matchAll(/\bcfg_attr\(/g)].map((found) => {
  const its = [""];
  let depth = 1;
  for (const [word] of text.slice(found.index + found[0].length).matchAll(/"(?:[^"\\]|\\[^])*"|\/\/.*|[^]/g)) {
    if (word === "(") depth++;
    if (word === ")" && --depth === 0) break;
    if (word === "," && depth === 1) its.push("");
    else if (!word.startsWith("//")) its[its.length - 1] += word;
  }
  return its.slice(1).map(one => one.trim());
});

/** What the marks in a file say: whether it is all of it, which tests, and which marks nobody would heed. */
export function marksIn(text) {
  const wrong = [], tests = [];
  const marks = [...text.matchAll(MARK)];
  if (marks.length !== text.split("on_a_mac_too").length - 1) wrong.push("has a mark that is not written as scripts/on-a-mac.mjs says");
  for (const [, name] of text.matchAll(/cfg_attr\(\s*(\w+)\s*,/g)) if (!SPELLED.includes(name)) wrong.push(`has the unknown mark ${name}`);
  if (conditional(text).flat().some(one => /^(?:tokio::)?test\b|^ignore\b/.test(one))) wrong.push("has a test only on some systems by way of cfg_attr, which nothing here reads. Write cfg above it");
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
  return places.some(one => tellApart(one.gates) && !isOfLinux(one));
}

/** Every mark that would be ignored or is too wide, and every test that would miss one. */
export function wrongMarks(root, packages, rustFiles) {
  const wrong = [], programs = packages.flatMap(one => one.targets).filter(hasTest).map(one => modulesOf(root, one.src_path));
  const makers = new Set(rustFiles.flatMap(file => makeTests(textOf(root, file)).map(one => one.name)));
  for (const file of rustFiles) {
    const text = textOf(root, file), marks = marksIn(text);
    wrong.push(...marks.wrong.map(why => `${file} ${why}`));
    const its = programs.filter(files => files.has(file));
    if (marks.whole || marks.tests.length > 0) {
      const below = its.flatMap(files => [...files].filter(([, { chain }]) => chain.includes(file)).map(([name]) => name));
      if (!below.some(name => TEST.test(textOf(root, name)))) wrong.push(`${file} has a mark, and no test belongs to it`);
      else if (marks.whole && !TEST.test(text)) wrong.push(`${file} has a mark for a whole file and no test itself. Mark what its modules have`);
      if (isOfLinux({ gates: topOf(text) }) || its.length > 0 && its.every(files => isOfLinux(files.get(file)))) wrong.push(`${file} has a mark, and only Linux compiles it`);
    }
    // What Linux does not compile runs nowhere without a mark, and what asks for the system expects something else there.
    const top = topOf(text), all = testsOf(text);
    const run = all.filter(one => !isOfLinux(one) && !isOfLinux({ gates: top }));
    if (!isOfLinux({ gates: top })) wrong.push(...all.filter(one => one.marked && isOfLinux(one)).map(one => `${file} has a mark at ${one.name}, and only Linux compiles it`));
    const isMarked = one => marks.whole || one.marked;
    for (const files of its) {
      const { chain, gates } = files.get(file);
      if (isOfLinux({ gates }) || chain.some(one => marksIn(textOf(root, one)).whole)) continue;
      const needs = run.filter(one => !isMarked(one) && (leavesOut(`${gates}\n${top}\n${one.gates}`, "linux") || SYSTEM.test(one.body)));
      wrong.push(...needs.map(one => `${file} has the test ${one.name}, which asks for the system or which Linux does not have, so it needs a mark`));
      if (!marks.whole) wrong.push(...[...macrosOf(text, gates, makers)].map(name => `${file} has the macro ${name}, whose tests ask for the system or are not on Linux. Write them out, each with a mark`));
      const [other, name] = PROVED_BY[file] ?? [];
      const there = name && marksIn(textOf(root, other));
      const isProved = marks.tests.length > 0 || name && textOf(root, other).includes(`fn ${name.split("::").at(-1)}(`) && (there.whole || there.tests.includes(name));
      if (run.length > 0 && needs.length === 0 && !isProved && (differs(text) || tellApart(gates))) wrong.push(`${file} has tests and code that differs by system, and none of them has a mark`);
    }
    // The one that is excused goes with pull request #366, and this with it.
    if (marks.whole && run.length > 0 && file !== "crates/runner/tests/runner_contract.rs" && !differs(text) && its.every(files => !tellApart(files.get(file).gates))) wrong.push(`${file} has a mark for a whole file, and nothing in it differs by system. Mark its tests one by one`);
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
