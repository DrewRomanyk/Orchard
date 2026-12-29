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
  write("crates/a/src/one.rs", `//! What it does.\n#![allow(dead_code)]\n${WHOLE}\nmod two;\n${A_TEST}`);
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
    ["#[cfg_attr(on_a_mac_too, ignore)]\n" + A_TEST, /not written as/],
    ['#[cfg_attr(on_a_mac_too, doc = "")]\n' + A_TEST, /not written as/],
    ["// " + ONE + A_TEST, /not written as/],
    ["#[cfg(on_a_mac_too)]\n" + A_TEST, /not written as/],
    [ONE + "fn helps() {}\n" + A_TEST, /stands above none/],
    [ONE + "mod tests {}\n" + A_TEST, /stands above none/],
    [ONE + "#[ignore]\n" + A_TEST, /never runs by itself/],
    ["use std::fs;\n" + WHOLE + A_TEST, /does not stand at its top/],
    ["mod tests {\n    " + WHOLE + "    #[test]\n    fn works() {}\n}\n", /does not stand at its top/],
    [WHOLE + "fn helps() {}\n", /no test belongs to it/],
    ['#![cfg(target_os = "linux")]\n' + WHOLE + A_TEST, /only Linux compiles it/],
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

test("a test beside code that differs by system needs the mark for its file", () => {
  const needs = (text) => {
    write("journeys/way.rs", text);
    return wrong("journeys/way.rs").some(one => one.includes("needs the mark for a whole file"));
  };
  assert(needs('#[cfg(target_os = "macos")]\n' + A_TEST));
  assert(needs('#[cfg(not(target_os = "linux"))]\n' + A_TEST));
  assert(needs(ONE + A_TEST + 'fn a() { if cfg!(target_os = "linux") {} }\n'), "a mark at one test is not enough");
  assert(needs('#[cfg(target_vendor = "apple")]\n' + A_TEST));
  assert(needs(A_TEST + 'fn a() { if std::env::consts::OS == "macos" {} }\n'));
  assert(!needs(WHOLE + '#[cfg(target_os = "macos")]\n' + A_TEST));
  assert(!needs('#[cfg(target_os = "linux")]\n' + A_TEST));
  assert(!needs('#![cfg(target_os = "linux")]\n' + A_TEST + 'const A: bool = cfg!(target_os = "linux");\n'));
  assert(!needs('#![cfg(target_os = "macos")]\n#[test]\n#[ignore = "By hand"]\nfn works() {}\n'), "it runs nowhere by itself");
  // The file itself says nothing about the system then.
  write("crates/a/src/lib.rs", '#[cfg(not(target_os = "linux"))]\nmod one;\n');
  assert.match(wrong("crates/a/src/one.rs")[0], /needs the mark/);
  write("crates/a/src/lib.rs", WHOLE + '#[cfg(not(target_os = "linux"))]\nmod one;\n');
  assert.deepEqual(wrong("crates/a/src/one.rs"), []);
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
