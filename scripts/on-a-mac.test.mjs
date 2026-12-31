// Guards rights: a mark for the Mac that nobody heeds is refused
// node --test scripts/on-a-mac.test.mjs
// Which marks count, and what is said about one that would be ignored.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { buildOf, chosenOf, markedPrograms, marksIn, needsAMac, taggedRuns, unmarked, wrongMarks } from "./on-a-mac.mjs";

const WHOLE = '#![cfg_attr(on_a_mac_too, doc = "Why")]\n';
const ONE = '#[cfg_attr(on_a_mac_too, doc = "Why")]\n';
const A_TEST = "#[test]\nfn works() {}\n";

let root;
const write = (file, text) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};
const packages = () => [{ name: "a", targets: [
  { name: "a", kind: ["lib"], src_path: join(root, "crates/a/src/lib.rs") },
  { name: "way", kind: ["test"], src_path: join(root, "journeys/way.rs") },
] }];
const wrong = (...files) => wrongMarks(root, packages(), files);
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "orchard-on-a-mac-")));
  write("crates/a/src/lib.rs", "mod one;\n");
  write("crates/a/src/one.rs", A_TEST);
  write("journeys/way.rs", A_TEST);
});
afterEach(() => rmSync(root, { recursive: true }));

test("a mark at the top counts for the file and its modules, and one above a test for that test", () => {
  assert.deepEqual(markedPrograms(root, packages()), []);
  write("crates/a/src/one.rs", `//! What it does.\n#![allow(dead_code)]\n${WHOLE}\nmod two;\n${A_TEST}const MAC: bool = cfg!(target_os = "macos");\n`);
  write("crates/a/src/one/two.rs", A_TEST);
  write("journeys/way.rs", `${A_TEST}mod tests {\n    mod inner {\n        #[test]\n        fn other() {}\n    }\n\n    /// What for.\n    #[test]\n    ${ONE}    fn works() {}\n}\n`);
  const [lib, way] = packages()[0].targets.map(one => chosenOf(root, one.src_path));
  assert.deepEqual(["one::works", "one::two::works", "onerous::works", "works"].map(lib.has), [true, true, false, false]);
  assert.deepEqual(["tests::works", "works", "tests::inner::works"].map(way.has), [true, false, false]);
  assert.deepEqual([lib.missing(["works"]), way.missing(["works"])], [["crates/a/src/one.rs"], ["journeys/way.rs, tests::works"]]);
  assert.deepEqual(wrong("crates/a/src/one.rs", "crates/a/src/one/two.rs", "journeys/way.rs"), []);
  const programs = markedPrograms(root, packages());
  assert.deepEqual(programs.map(one => one.target), ["a", "way"]);
  assert.deepEqual(buildOf(programs), ["--lib", "--test", "way"]);
  assert.deepEqual(unmarked(root, packages()), [{ name: "way", count: 2 }]);
});

test("a mark that nobody would heed is named", () => {
  for (const [text, why] of [
    ['#[cfg_attr(on_a_mac_to, doc = "Why")]\n' + A_TEST, /unknown mark on_a_mac_to$/],
    ['#[cfg_attr(on_mac, doc = "Why")]\n' + A_TEST, /unknown mark on_mac$/],
    ["#[cfg_attr(on_a_mac_too, inline)]\n" + A_TEST, /not written as/],
    ['#[cfg_attr(on_a_mac_too, doc = "")]\n' + A_TEST, /not written as/],
    ["// " + ONE + A_TEST, /not written as/],
    ["#[cfg(on_a_mac_too)]\n" + A_TEST, /not written as/],
    [ONE + "fn helps() {}\n" + A_TEST, /stands above none/],
    [ONE + "mod tests {}\n" + A_TEST, /stands above none/],
    [ONE + "#[ignore]\n" + A_TEST, /never runs by itself/],
    ['#[cfg_attr(target_os = "linux", ignore)]\n' + A_TEST + ONE + "#[test]\nfn other() {}\n", /Write cfg above it$/],
    ["#[cfg_attr(test, allow(dead_code))]\n#[cfg_attr(all(unix, test), allow(dead_code))]\nfn helps() {}\n" + ONE + "fn no() {}\n", /stands above none/],
    ['#[cfg_attr(not(unix), ignore = "Why")]\n' + A_TEST, /Write cfg above it$/],
    ...["test", "test, should_panic", 'tokio::test(flavor = "current_thread")', "// Why, so\n    test", "should_panic, test"].map(one =>
      [`#[cfg_attr(target_os = "macos", ${one})]\nfn works() {}\n${ONE}#[test]\nfn other() {}\n`, /Write cfg above it$/]),
    ["use std::fs;\n" + WHOLE + A_TEST, /does not stand at its top/],
    ["mod tests {\n    " + WHOLE + "    #[test]\n    fn works() {}\n}\n", /does not stand at its top/],
    [WHOLE + "fn helps() {}\n", /no test belongs to it/],
    ['#![cfg(target_os = "linux")]\n' + WHOLE + A_TEST, /only Linux compiles it/],
    ['#[cfg(target_os = "linux")]\n' + ONE + A_TEST, /at works, and only Linux compiles it$/],
    ['#[cfg(all(\n    test,\n    target_os = "linux"\n))]\nmod tests {\n    ' + ONE + "    #[test]\n    fn works() {}\n}\n", /at tests::works, and only Linux compiles it$/],
  ]) {
    write("journeys/way.rs", text);
    const said = wrong("journeys/way.rs");
    assert.equal(said.length, 1, text + said);
    assert.match(said[0], why, text);
  }
  write("crates/a/src/lib.rs", '#[cfg(target_os = "linux")]\nmod one;\n');
  write("crates/a/src/one.rs", ONE + A_TEST);
  assert.match(wrong("crates/a/src/one.rs")[0], /only Linux compiles it/);
  write("journeys/apart.rs", WHOLE + A_TEST);
  assert.match(wrong("journeys/apart.rs")[0], /no test belongs to it/, "no program has this file");
  assert.deepEqual(marksIn(ONE + A_TEST), { whole: false, tests: ["works"], wrong: [] });
});

test("a test that only a Mac has, and one that asks for the system, needs a mark of its own", () => {
  const needs = (text) => {
    write("journeys/way.rs", text);
    return wrong("journeys/way.rs").map(one => /has the test (\S+), .* so it needs a mark$/.exec(one)?.[1] ?? one);
  };
  const ASKS = '#[test]\nfn asks() {\n    if cfg!(target_os = "linux") {}\n}\n';
  assert.deepEqual(needs('#[cfg(target_os = "macos")]\n' + A_TEST), ["works"]);
  assert.deepEqual(needs('#[cfg(not(target_os = "linux"))]\n' + A_TEST), ["works"]);
  assert.deepEqual(needs('#[test]\n#[cfg(target_vendor = "apple")]\nfn works() {}\n'), ["works"]);
  assert.deepEqual(needs('#![cfg(target_os = "macos")]\n' + ONE + A_TEST + "#[test]\nfn other() {}\n"), ["other"], "the whole file is for a Mac");
  assert.deepEqual(needs(ONE + A_TEST + ASKS), ["asks"], "a mark at another test is not enough");
  assert.deepEqual(needs('#[test]\nfn asks() {\n    assert_eq!(std::env::consts::OS, "macos");\n}\n'), ["asks"]);
  const MOD = 'mod tests {\n    #[test]\n    fn works() {}\n}\n';
  assert.deepEqual(needs('#[cfg(all(test, target_os = "macos"))]\n' + MOD), ["tests::works"]);
  assert.deepEqual(needs('#[cfg(all(test, target_os = "linux"))]\n' + MOD), []);
  assert.deepEqual(needs('#[cfg(any(target_os = "macos", target_os = "linux"))]\n' + MOD), [], "Linux has it too");
  assert.deepEqual(needs(A_TEST + ONE + ASKS), []);
  assert.deepEqual(needs(WHOLE + '#[cfg(target_os = "macos")]\n' + A_TEST), []);
  assert.deepEqual(needs('#[cfg(target_os = "linux")]\n' + ASKS), []);
  assert.deepEqual(needs('#![cfg(target_os = "linux")]\n' + ASKS), []);
  assert.deepEqual(needs('#![cfg(target_os = "macos")]\n#[test]\n#[ignore = "By hand"]\nfn works() {}\n'), [], "it runs nowhere by itself");
  // However a condition is written. A mark at another test makes up for none of them.
  const MARKED = ONE + "#[test]\nfn marked() {}\n";
  for (const [gate, is] of [
    ['#[cfg(target_os = "macos")]\n\n', ["tests::works"]],
    ['#[cfg(all(\n    test,\n    target_os = "macos"\n))]\n// Why.\n', ["tests::works"]],
    ['#[cfg(not(any(target_os = "linux", target_os = "windows")))]\n', ["tests::works"]],
    ['#[cfg(not(all(test, target_os = "linux")))]\n', ["tests::works"]],
    ['#[cfg(any(windows, all(unix, not(target_os = "linux"))))]\n', ["tests::works"]],
    ['#[cfg(all(target_os = "macos", target_arch = "aarch64"))]\n', ["tests::works"]],
    ['#[cfg(any(\n    windows, // Here, it is Windows\n    target_os = "macos"\n))]\n', ["tests::works"]],
    ['#[cfg(target_arch = "aarch64")]\n', ["tests::works"]],
    ['#[cfg(not(target_arch = "x86_64"))]\n', ["tests::works"]],
    ['#[cfg(not(target_env = "gnu"))]\n', ["tests::works"]],
    ['#[cfg(target_env = "musl")]\n', []],
    ['#[cfg(target_arch = "x86_64")]\n', []],
    ['#[cfg(any(target_os = "linux", target_os = "android"))]\n', []],
    ['#[cfg(all(target_os = "linux", test))]\n', []],
    ['#[cfg(any(windows, target_arch = "x86_64"))]\n', []],
    ['#[cfg(target_os = "macos")]\n#[doc = "A list [1]"]\n', ["tests::works"]],
    ['// #[cfg(target_os = "macos")]\n', []],
  ]) assert.deepEqual(needs(MARKED + gate + MOD), is, gate);
  assert.equal(chosenOf(root, join(root, "journeys/way.rs")).has("tests::works"), false);
  assert.deepEqual(needs(MARKED + MOD.replace("{\n", '{\n    //! What for.\n    #![cfg(target_os = "macos")]\n\n')), ["tests::works"]);
  assert.deepEqual(needs(MARKED + "#[test]\nfn asks() {\n    // Not target_os.\n}\n"), []);
  // Two of one name, of which each system has one.
  const both = (mark) => `#[cfg(target_os = "linux")]\n${A_TEST}#[cfg(target_os = "macos")]\n${mark}${A_TEST}`;
  assert.deepEqual([needs(both(ONE)), needs(MARKED + both(""))], [[], ["works"]]);
  write("journeys/way.rs", `#[cfg(target_os = "linux")]\n${ONE}${A_TEST}#[cfg(target_os = "macos")]\n${A_TEST}`);
  assert.equal(wrong("journeys/way.rs").length, 2, "the mark stands at the wrong one");
  // Nobody sees the names that a macro makes.
  const makes = (body, above) => `${MARKED}macro_rules! many {\n    ($name:ident) => {\n        #[test]\n        fn $name() {${body}}\n    };\n}\n${above}many!(one);\n`;
  assert.deepEqual(needs(makes("", "")), []);
  assert.match(needs(makes("", '#[cfg(target_os = "macos")]\n'))[0], /has the macro many/);
  assert.match(needs(makes(' cfg!(target_os = "macos"); ', ""))[0], /has the macro many/);
  assert.match(needs(makes(' cfg!(target_os = "linux"); ', '#[cfg(target_os = "linux")]\n'))[0], /has the macro many/, "a module can use it on a Mac");
  assert.deepEqual(needs('#![cfg(target_os = "linux")]\n' + makes(' cfg!(target_os = "linux"); ', "").replace(ONE, "")), [], "only Linux has its tests");
  assert.deepEqual(needs(makes("\n            // Not target_os.\n        ", "")), []);
  const inside = makes("", "").split("\n").map(line => line && "    " + line).join("\n");
  assert.match(needs(`#[cfg(target_os = "macos")]\nmod tests {\n${inside}}\n`)[0], /has the macro many/);
  // The file itself says nothing about the system then.
  write("crates/a/src/lib.rs", '#[cfg(not(target_os = "linux"))]\nmod one;\n');
  assert.match(wrong("crates/a/src/one.rs")[0], /has the test works/);
  write("crates/a/src/lib.rs", '#![cfg(target_os = "macos")]\nmod one;\n');
  assert.match(wrong("crates/a/src/one.rs")[0], /has the test works/);
  write("crates/a/src/one.rs", makes("", ""));
  assert.match(wrong("crates/a/src/one.rs")[0], /has the macro many/);
  // It stands in another file than its use.
  const [macro] = makes("", "").replace(MARKED, "").split("many!"), [asks] = makes(' cfg!(target_os = "macos"); ', "").replace(MARKED, "").split("many!");
  write("crates/a/src/one.rs", "many!(works);\n");
  for (const [text, file] of [[macro, "crates/a/src/one.rs"], [asks, "crates/a/src/lib.rs"]]) {
    write("crates/a/src/lib.rs", `${text}#[cfg(target_os = "macos")]\nmod one;\n`);
    assert(wrong("crates/a/src/lib.rs", "crates/a/src/one.rs").some(one => one.startsWith(`${file} has the macro many`)), file);
  }
  write("crates/a/src/lib.rs", `${macro}mod one;\n`);
  assert.deepEqual(wrong("crates/a/src/lib.rs", "crates/a/src/one.rs"), []);
  write("crates/a/src/one.rs", A_TEST);
  write("crates/a/src/lib.rs", '#[cfg(any(target_os = "linux", target_os = "macos"))]\nmod one;\n');
  assert.deepEqual(wrong("crates/a/src/one.rs"), [], "both have it");
  write("crates/a/src/one.rs", WHOLE + A_TEST);
  assert.match(wrong("crates/a/src/one.rs")[0], /Mark its tests one by one$/);
  write("crates/a/src/one.rs", A_TEST);
  write("crates/a/src/lib.rs", '// Not target_os, and not #[path = "old.rs"].\nmod one;\n');
  assert.deepEqual(wrong("crates/a/src/one.rs"), []);
  write("crates/a/src/old.rs", "");
  write("crates/a/src/lib.rs", '#[cfg(target_os = "macos")] // Formerly #[path = "old.rs"]\nmod one;\n');
  assert.match(wrong("crates/a/src/one.rs")[0], /has the test works/);
  write("crates/a/src/lib.rs", '#[cfg(target_os = "macos")]\n#[path = ".//one.rs"]\nmod other;\n');
  assert.match(wrong("crates/a/src/one.rs")[0], /has the test works/, "no comment begins inside of a path");
  write("crates/a/src/lib.rs", '#[cfg(all(\n    test,\n    target_os = "macos"\n))]\n// Why.\nmod one;\n');
  assert.match(wrong("crates/a/src/one.rs")[0], /has the test works/);
  write("crates/a/src/lib.rs", WHOLE + '#[cfg(not(target_os = "linux"))]\nmod one;\n');
  assert.deepEqual(wrong("crates/a/src/one.rs"), []);
});

for (const after of [' /* formerly #[path = "old.rs"] */', '\n#[doc = "a \\" b"]']) {
  test('a module keeps its path and gate across' + after, () => {
    write("crates/a/src/old.rs", "");
    write("crates/a/src/lib.rs", '#[cfg(target_os = "macos")]\n#[path = "one.rs"]' + after + '\nmod other;\n');
    assert.match(wrong("crates/a/src/one.rs")[0], /has the test works/);
  });
}

test("where code differs by system, a test beside it or the named one elsewhere has a mark", () => {
  const code = 'fn a() { if cfg!(target_os = "linux") {} }\n';
  const said = (file, text) => {
    write(file, text);
    return wrong(file);
  };
  assert.match(said("journeys/way.rs", A_TEST + code)[0], /none of them has a mark$/);
  assert.deepEqual(said("journeys/way.rs", ONE + A_TEST + code), []);
  for (const some of ['all(unix, target_arch = "x86_64")', 'not(target_env = "gnu")']) assert.match(said("journeys/way.rs", `${A_TEST}#[cfg(${some})]\nfn a() {}\n`)[0], /none of them has a mark$/, some);
  assert.deepEqual(said("journeys/way.rs", code), [], "it has no test");
  assert.deepEqual(said("journeys/way.rs", `mod tests {\n    #[cfg(target_os = "linux")]\n    #[test]\n    fn works() {}\n\n    #[test]\n    fn other() {}\n}\n`), [], "only a test of Linux asks");
  // Those that are named in `PROVED_BY`.
  write("crates/a/src/lib.rs", '#[path = "../../host/src/orchard/previews.rs"]\nmod previews;\n');
  const previews = () => said("crates/host/src/orchard/previews.rs", A_TEST + code);
  const there = (mark = "") => `mod tries {\n    ${mark}    #[test]\n    fn another_program_on_its_port_ends_it() {}\n}\n`;
  assert.match(previews()[0], /none of them has a mark$/);
  write("journeys/try-a-result.rs", there());
  assert.match(previews()[0], /none of them has a mark$/);
  write("journeys/try-a-result.rs", WHOLE + A_TEST);
  assert.match(previews()[0], /none of them has a mark$/, "that test is gone");
  write("journeys/try-a-result.rs", there(ONE));
  assert.deepEqual(previews(), []);
});

test("a whole file has a mark only where it differs by system itself", () => {
  write("journeys/way.rs", WHOLE + A_TEST);
  assert.match(wrong("journeys/way.rs")[0], /Mark its tests one by one$/);
  write("journeys/way.rs", WHOLE + A_TEST + 'fn a() { if cfg!(target_os = "linux") {} }\n');
  assert.deepEqual(wrong("journeys/way.rs"), []);
  for (const nothing of ['#[cfg(target_os = "linux")]\n#[test]\nfn other() {}\n', "// Not target_os.\n"]) {
    write("journeys/way.rs", WHOLE + A_TEST + nothing);
    assert.match(wrong("journeys/way.rs")[0], /Mark its tests one by one$/);
  }
  write("crates/a/src/lib.rs", '#[cfg(not(target_os = "linux"))]\nmod one;\n');
  write("crates/a/src/one.rs", WHOLE + A_TEST);
  assert.deepEqual(wrong("crates/a/src/one.rs"), []);
  write("crates/a/src/lib.rs", WHOLE + '#[cfg(not(target_os = "linux"))]\nmod one;\n');
  assert.match(wrong("crates/a/src/lib.rs")[0], /no test itself/, "it would mark a whole library");
});

test("whoever changes code for a Mac, code that asks for the system or a file with a mark has to try it there", () => {
  const needs = (file, ...texts) => needsAMac(root, packages(), file, texts.length > 0 ? texts : undefined);
  assert(!needs("crates/a/src/one.rs"));
  assert(needs("crates/a/src/one.rs", 'fn a() { if cfg!(target_os = "linux") {} }\n'));
  assert(needs("crates/a/src/one.rs", "", ONE + A_TEST), "the mark was taken away");
  assert(!needs("crates/a/src/one.rs", '#[cfg(target_os = "linux")]\nfn a() {}\n'));
  write("crates/a/src/lib.rs", '#[cfg(not(target_os = "linux"))]\nmod one;\n');
  assert(needs("crates/a/src/one.rs"));
  write("crates/a/src/lib.rs", '#[cfg(target_os = "linux")]\nmod one;\n');
  assert(!needs("crates/a/src/one.rs"));
  assert(needs("extensions/a.mjs", 'if (process.platform === "darwin") {}'));
  assert(needs("web/tests/host/a.spec.ts", 'test("a", { tag: "@mac" }, () => {});'));
  assert(!needs("docs/a.md", "process.platform"));
  for (const name of ["playwright", "playwright.host"]) assert(needs(`web/${name}.config.ts`, "export default {};"), "a Mac plays the panel with these settings too");
});

test("a tag of Playwright counts at a test and for a whole run, and an unknown one is named", () => {
  const said = (text) => {
    write("web/tests/host/a.spec.ts", text);
    return wrong();
  };
  assert.deepEqual(said('test("a", { tag: "@mac" }, () => {});\nshow({ tag: "news" });\n'), []);
  assert.deepEqual(taggedRuns(root), ["host"]);
  assert.deepEqual(said('test("a", { tag: ["@mac"] }, () => {});\n'), []);
  assert.deepEqual(taggedRuns(root), ["host"]);
  for (const tag of ['"@macos"', '["@mac", "@slow"]', '["@slow", "@mac"]', "MAC"]) assert.match(said(`test("a", { tag: ${tag} }, () => {});\n`)[0], /unknown tag/, tag);
  for (const [text, is] of [['{ tag:"@mac" }', []], ['{ "tag" :\n  ["@mac"] }', []]]) {
    assert.deepEqual(said(`test("a", ${text}, () => {});\n`), is);
    assert.deepEqual(taggedRuns(root), ["host"], text);
  }
  assert.match(said('test("a", { tag:"@mca" }, () => {});\n')[0], /unknown tag/);
  assert.match(said('const tag = "@mac";\ntest("a", { tag }, () => {});\n')[0], /does not stand at its test/);
  assert.match(said('test("a @mac", () => {});\n')[0], /in the name of a test/);
  said("");
  write("web/playwright.panel.config.ts", 'use: devices["Desktop Safari"],\n');
  assert.match(wrong()[0], /Safari's engine/);
  write("web/playwright.panel.config.ts", 'tag: "@mac",\nuse: devices["Desktop Safari"],\n');
  assert.deepEqual([wrong(), taggedRuns(root)], [[], ["panel"]]);
});
