// node --test scripts/strict.test.mjs
// Which changes are strict, with changes that are made up. check.test.mjs and merge.test.mjs have what follows from that.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AREAS, areasOf, changesOf, guardsOfAreas, hostTestsOfAreas, saidStrict } from "./strict.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const of = (file, { gone = [], added = ["x"] } = {}) => areasOf([{ file, gone, added }]).join(",");
const ALL = AREAS.join(",");

test("the files that hold the rules make a change strict, by what they decide", () => {
  for (const [file, is] of [
    ["crates/store/src/schema.sql", "data"], ["crates/store/src/host.sql", "data"], ["crates/store/src/lib.rs", "data"], ["crates/host/src/orchard/go_back.rs", "data"], ["crates/host/src/data.rs", "data"],
    ["crates/host/src/guard.rs", "rights"], ["crates/host/src/orchard/who_may.rs", "rights"], ["crates/store/src/action_rules.rs", "rights"], ["crates/core/src/may_create.rs", "rights"],
    ["web/src/ui/parts.tsx", "rights"], ["web/src/ui/moved.ts", "rights"], ["scripts/strict.mjs", "rights"], ["scripts/merge.mjs", "rights"], ["scripts/github/checks.mjs", "rights"], [".github/workflows/check.yml", "rights"],
    ["crates/host/src/orchard/runs.rs", "start"], ["crates/host/src/orchard/held_room.rs", "start"], ["crates/runner/src/sandbox/mac.rs", "start"], ["contracts/runner/plan.json", "start"], ["runners/t3-code/t3.mjs", "start"],
    ["crates/runner/src/git/publish.rs", ""], ["crates/store/src/home.rs", ""], ["crates/host/src/orchard/show.rs", ""], ["crates/host/demo/story.json", ""], ["web/src/screens/Home.tsx", ""], ["scripts/tidy.mjs", ""], ["docs/handoff.md", ""], ["contracts/runner/README.md", ""],
  ]) assert.equal(of(file), is, file);
});

test("a file in crates/ that nobody gave a place counts as all areas", () => {
  for (const file of ["crates/store/src/new_rules.rs", "crates/host/src/orchard/brand_new.rs", "crates/core/src/more.rs", "crates/host/src/orchard/runs_too.rs", "crates/new/src/lib.rs"]) assert.equal(of(file), ALL, file);
});

test("each file of crates/ that is there has its place, and each name in the table is one of a file", () => {
  const files = execFileSync("git", ["ls-files", "crates"], { cwd: root, encoding: "utf8" }).split("\n").filter(file => file && existsSync(join(root, file)));
  assert.deepEqual(files.filter(file => of(file) === ALL), []);
  const text = execFileSync("cat", [join(root, "scripts/strict.mjs")], { encoding: "utf8" });
  for (const [, crate, names] of text.matchAll(/\b(core|store|host)\("([^"]+)"\)/g)) {
    // `orchard/(a|b)` stands behind the others.
    const [, first, inner] = /^(.*?)\|?(?:orchard\/\((.+)\))?$/.exec(names);
    for (const name of [...first.split("|"), ...(inner ?? "").split("|").map(one => one && `orchard/${one}`)].filter(Boolean)) {
      assert(["", ".rs"].some(end => existsSync(join(root, `crates/${crate}/src/${name}${end}`))), `${crate} ${name}`);
    }
  }
});

test("whoever takes away or loosens a test of an area is strict as well, and whoever adds one is not", () => {
  const file = "journeys/who-accepts.rs", page = "web/tests/browser/decisions.spec.ts";
  for (const [gone, added] of [
    [["#[test]", "fn nobody_else_may() {", "assert!(no);"], []], [["assert_eq!(a, b);"], ["let _ = a;"]], [["#[tokio::test]"], []], [["assert!(one);", "assert!(two);"], ["assert!(one);"]],
    [[], ['#[ignore = "slow"]']], [[], ["#[cfg_attr(not(unix), ignore)]"]],
  ]) assert.equal(of(file, { gone, added }), "rights", `${gone} -> ${added}`);
  for (const [gone, added] of [[["test('a tap', async () => {"], []], [["await expect(page).toBe(1);"], []], [["test('a', x);"], ["test.skip('a', x);"]], [["test('a', x);"], ["test.fixme('a', x);"]]]) assert.equal(of(page, { gone, added }), "rights", `${gone} -> ${added}`);
  assert.equal(of(file, { gone: ["let a = 1;"], added: ["#[test]", "assert!(more);"] }), "");
  assert.equal(of(file, { gone: ["assert!(old);"], added: ["assert!(new);"] }), "", "a reviewer has to say whether it asks for less");
  assert.equal(of("journeys/one-tap.rs", { gone: ["assert!(x);"], added: [] }), "start");
  assert.equal(of("crates/runner/tests/sandbox.rs", { gone: ["assert!(x);"], added: [] }), "start");
  assert.equal(of("journeys/go-back.rs", { gone: ["assert!(x);"], added: [] }), "data");
  assert.equal(of("web/tests/host/stranger.spec.ts", { gone: ["expect(x)"], added: [] }), "rights");
  assert.equal(of("scripts/merge.test.mjs", { gone: ["assert(x)"], added: [] }), "rights");
  assert.equal(of("journeys/kinds.rs", { gone: ["assert!(x);"], added: [] }), "", "it guards none of these");
});

test("a comment or the name of a module decides nothing, and a picture or a new file may", () => {
  const folder = mkdtempSync(join(tmpdir(), "strict-")), git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", "-c", "commit.gpgSign=false", ...args], { cwd: folder, encoding: "utf8" }).trim();
  const write = (file, text) => {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), text);
  };
  try {
    git("init", "--quiet");
    write("crates/store/src/lib.rs", "// Why\nmod a;\npub const X: i64 = 1;\n");
    write("crates/store/src/schema.sql", "-- Why\nCREATE TABLE a (b);\n");
    write("crates/host/src/guard.rs", "fn a() {}\n");
    write("journeys/who-accepts.rs", "#[test]\nfn a() { assert!(b); }\n");
    git("add", ".");
    git("commit", "--quiet", "-m", "Before");
    const now = () => areasOf(changesOf(folder, "HEAD")).join(",");
    assert.equal(now(), "");
    write("crates/store/src/lib.rs", "// Another reason\nmod a;\npub(crate) mod b;\npub const X: i64 = 1;\n");
    write("crates/store/src/schema.sql", "-- Another\n\nCREATE TABLE a (b);\n");
    assert.equal(now(), "");
    write("crates/store/src/lib.rs", "mod a;\npub const X: i64 = 2;\n");
    assert.equal(now(), "data");
    rmSync(join(folder, "crates/host/src/guard.rs"));
    assert.equal(now(), "data,rights", "one that is gone");
    git("checkout", "--quiet", ".");
    // One that moved is gone from its place.
    git("mv", "journeys/who-accepts.rs", "journeys/elsewhere.rs");
    assert.equal(now(), "rights");
    git("reset", "--quiet", "--hard");
    write("crates/core/src/new.rs", "fn a() {}\n");
    assert.equal(now(), ALL, "also before somebody commits it");
    git("add", ".");
    git("commit", "--quiet", "-m", "After");
    assert.equal(areasOf(changesOf(folder, "HEAD~1", "HEAD")).join(","), ALL);
    execFileSync("chmod", ["+x", join(folder, "crates/host/src/guard.rs")]);
    assert.equal(now(), "rights", "a change without lines");
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("a word in the text or in a review can only add an area", () => {
  for (const [said, is] of [
    ["", ""], [undefined, ""], ["Strict: no", ""], ["It is strict: very", ""], ["Strict: data", "data"], ["Why\r\nStrict: rights, data\r\nmore", "data,rights"], ["**Strict:** start and data", "data,start"], ["- strict: Rights.", "rights"],
    ["Strict: everything", ALL], ["Strict: datta", ALL], ["Strict:", ""], ["Strict: no, only the page looks different", ""], ["Strict: no, but rights", "rights"],
  ]) assert.equal(saidStrict(said).join(","), is, String(said));
  assert.equal(saidStrict("Strict: data", "Strict: no", "Strict: start").join(","), "data,start");
});

test("each area has guards, and all of them are there", () => {
  for (const area of AREAS) assert(guardsOfAreas([area]).length > 3, area);
  for (const name of guardsOfAreas(AREAS)) assert(["journeys", "crates/runner/tests", "crates/host/tests", "crates/packs/tests"].some(folder => existsSync(join(root, folder, `${name}.rs`))), name);
  for (const file of hostTestsOfAreas(AREAS)) assert(existsSync(join(root, file)), file);
  assert(guardsOfAreas(["rights"]).includes("let-a-bot-merge") && guardsOfAreas(["start"]).includes("closed-room") && guardsOfAreas(["data"]).includes("killed-host"));
});
