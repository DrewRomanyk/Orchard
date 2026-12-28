// Guards rights: which changes are strict
// node --test scripts/strict.test.mjs
// Which changes are strict, with changes that are made up. check.test.mjs and merge.test.mjs have what follows from that.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AREAS, areasOf, changesOf, guardsOfAreas, hostTestsOfAreas, saidStrict } from "./strict.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const of = (file, { decides = true, lost = [] } = {}) => areasOf([{ file, decides, lost }]).join(",");
const ALL = AREAS.join(",");

test("the files that hold the rules make a change strict, by what they decide", () => {
  for (const [file, is] of [
    ["crates/store/src/schema.sql", "data"], ["crates/store/src/host.sql", "data"], ["crates/store/src/lib.rs", "data"], ["crates/host/src/orchard/go_back.rs", "data"], ["crates/host/src/data.rs", "data"],
    ["crates/host/src/guard.rs", "rights"], ["crates/host/src/server.rs", "rights"], ["crates/host/src/panel.rs", "rights"], ["crates/host/src/tools.rs", "rights"], ["crates/host/src/orchard/who_may.rs", "rights"], ["crates/store/src/action_rules.rs", "rights"], ["crates/core/src/may_create.rs", "rights"],
    ["web/src/ui/parts.tsx", "rights"], ["web/src/ui/moved.ts", "rights"], ["scripts/strict.mjs", "rights"], ["scripts/merge.mjs", "rights"], [".github/workflows/check.yml", "rights"],
    ["crates/host/src/orchard/runs.rs", "start"], ["crates/host/src/orchard/held_room.rs", "start"], ["crates/runner/src/sandbox/mac.rs", "start"], ["contracts/runner/plan.json", "start"], ["runners/t3-code/t3.mjs", "start"],
    ["crates/runner/src/git/publish.rs", ""], ["crates/runner/src/adapter/models.rs", ""], ["crates/store/src/home.rs", ""], ["crates/host/src/orchard/show.rs", ""], ["crates/host/demo/story.json", ""], ["web/src/screens/Home.tsx", ""], ["scripts/tidy.mjs", ""], ["scripts/github/checks.mjs", ""], ["docs/handoff.md", ""], ["contracts/runner/README.md", ""],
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

/** A folder with these files committed, and what makes its changes strict. */
function folder(files, use) {
  const its = mkdtempSync(join(tmpdir(), "strict-")), git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", "-c", "commit.gpgSign=false", ...args], { cwd: its, encoding: "utf8" }).trim();
  const write = (file, text) => {
    mkdirSync(dirname(join(its, file)), { recursive: true });
    writeFileSync(join(its, file), text);
  };
  try {
    git("init", "--quiet");
    for (const [file, text] of Object.entries(files)) write(file, text);
    git("add", ".");
    git("commit", "--quiet", "-m", "Before");
    use({ its, git, write, now: () => areasOf(changesOf(its, "HEAD")).join(",") });
  } finally {
    rmSync(its, { recursive: true });
  }
}

test("whoever takes away a test of an area or keeps it from running is strict as well, and whoever adds or alters one is not", () => {
  const apart = "crates/host/src/guard/tests.rs", file = "journeys/who-accepts.rs", page = "web/tests/host/stranger.spec.ts", inner = "crates/store/src/lib.rs", one = "// Guards rights: who accepts\n#[test]\nfn a() {\n    assert!(b);\n}\n", tap = "// Guards leaves: what gets out\ntest('a', async () => {\n  expect(1);\n});\n", mine = `const A: u8 = 1;\n#[cfg(test)]\nmod tests {\n    #[tokio::test]\n    async fn a() {}\n}\n`;
  folder({ [file]: one, [page]: tap, [inner]: mine, [apart]: one }, ({ git, write, now }) => {
    for (const [where, text, is] of [
[file, "fn a() {}\n", "rights"], [file, `#[ignore = "slow"]\n${one}`, "rights"], [file, `#[cfg_attr(not(unix), ignore)]\n${one}`, "rights"], [file, one + one.replace("a()", "c()").replace(/.*\n/, ""), ""], [file, one.replace("assert!(b)", "let _ = b"), ""],
      [page, "", "rights"], [page, tap.replace("test(", "test.skip("), "rights"], [page, tap.replace("test(", "test.fixme("), "rights"], [page, tap.replace("  expect", "  test.skip(isLate);\n  expect"), "rights"], [page, tap + tap.replace(/.*\n/, ""), ""],
      [apart, "", "rights"], [apart, one + one.replace("a()", "c()").replace(/.*\n/, ""), ""],
      [inner, mine.replace("    #[tokio::test]\n", ""), "data"], [inner, mine.replace("{}", "{ more(); }"), ""],
    ]) {
      write(where, text);
      assert.equal(now(), is, `${where}: ${text}`);
      git("checkout", "--quiet", ".");
    }
  });
});

test("whoever takes a mark away is strict in its area, and whoever adds one or sorts a file is not", () => {
  const body = "\nuse b;\n#[test]\nfn a() {}\n", one = "// Guards data: once\n#[test]\nfn a() {}\n";
  for (const [before, now, is] of [
    ["// Guards room, data: x", "// Guards data: x", "start"], ["// Guards room, data: x", "// Guards data, room: another reason", ""], ["// Guards tap: x", "// Guards nothing", "rights"], ["// Guards leaves: x", "// Guards tap: x", "rights"],
    ["// Guards nothing", "// Guards tap: x", ""], ["", "// Guards tap: x", ""], ["", "// Guards nothing", ALL], ["// Guards tap: x", "", ""],
  ]) folder({ "journeys/a.rs": before + body }, (its) => {
    its.write("journeys/a.rs", now + body);
    assert.equal(its.now(), is, `${before} -> ${now}`);
  });
  for (const [before, now, is] of [
    [`// Guards nothing\nuse b;\n${one}`, `// Guards nothing${body}`, "data"], [`// Guards data: x\nuse b;\n${one}`, `// Guards data: x${body}`, ""], [`// Guards nothing\nuse b;\n${one}`, `// Guards nothing\nuse b;\n${one}${one.replace("a()", "b()")}`, ""],
    [`// Guards nothing\nuse b;\n${one}`, "// Guards nothing\n", "data"], [`// Guards nothing${body}`, "// Guards nothing\n", ""], [`// Guards tap: x\nuse b;\n${one}`, "", "data,rights"], [body, "", ALL],
  ]) folder({ "journeys/a.rs": before }, (its) => {
    its.write("journeys/a.rs", now);
    assert.equal(its.now(), is, `${before} -> ${now}`);
  });
  folder({ "journeys/helper.rs": "// Guards data: x\nfn a() {}\n" }, (its) => {
    its.write("journeys/helper.rs", "fn a() {}\n");
    assert.equal(its.now(), "", "it has no tests");
  });
});

test("of a page's parts and of the owner's desk only what decides on a tap counts", () => {
  const parts = "web/src/ui/parts.tsx", desk = "crates/host/src/orchard/owner.rs", ways = "crates/host/src/owner.rs";
  folder({
    [parts]: "export function Act(p) {\n  return tap(p);\n}\nexport function Badge(p) {\n  return red;\n}\n",
    [desk]: "impl A {\n    fn accept() {\n        if a != b { return outdated(a); }\n    }\n    fn show() {\n        a();\n    }\n}\n",
    [ways]: 'fn all() {\n    Route::new(Access::Owner, Method::GET, "/a", a);\n    Route::new(\n        Access::Anyone,\n        Method::POST,\n        "/b",\n        sign_in,\n    );\n    name("a");\n}\nasync fn sign_in() {\n    check();\n}\nasync fn other() {\n    look();\n}\n',
  }, ({ git, write, now, its }) => {
    for (const [file, was, will, is] of [
      [parts, "red", "blue", ""], [parts, "tap(p)", "twice(p)", "rights"], [parts, "function Act", "function Do", "rights"], [desk, "a();", "b();", ""], [desk, "a != b", "false", "rights"], [desk, "outdated(a)", "fine()", "rights"],
      [ways, 'name("a")', 'name("b")', ""], [ways, "Access::Owner", "Access::Anyone", "rights"], [ways, "Access::Anyone", "Access::Panel", "rights"], [ways, "check()", "true", "rights"], [ways, "look()", "see()", ""],
      [ways, '    name("a");', '    Route::new(Access::Panel, Method::GET, "/c", c);', "rights"],
    ]) {
      const text = readFileSync(join(its, file), "utf8");
      assert(text.includes(was), was);
      write(file, text.replace(was, will));
      assert.equal(now(), is, `${was} -> ${will}`);
      git("checkout", "--quiet", ".");
    }
  });
});

test("something new in core or the store that keeps nothing decides nothing until a rule uses it", () => {
  const old = "impl Store {\n    pub fn a(&self) {\n        one();\n    }\n}\n", at = (file, more, is) => folder({ [file]: old }, ({ write, now }) => {
    write(file, old.replace(/\}\n$/, `${more}}\n`));
    assert.equal(now(), is, `${file}: ${more}`);
  });
  const fn = (body, head = "pub async fn b(&self)") => `    ${head} {\n        ${body}\n    }\n`, store = "crates/store/src/sessions.rs", core = "crates/core/src/accept.rs";
  at(store, fn('query("SELECT 1").fetch(&self.0);'), "");
  at(core, fn("self.x();"), "");
  for (const body of ['query("DELETE FROM a").fetch(&self.0);', "x.execute(&self.0);", "tx.commit().await?;", "self.accept();", "accept(self);", "accept(a, &self, b);"]) at(store, fn(body), "rights");
  at(core, fn("x();", "fn b(&self)"), "rights");
  at(core, fn("x();", "pub fn a(&self)"), "rights");
  at("crates/host/src/guard.rs", fn("x();"), "rights");
  folder({ [core]: old }, ({ write, now }) => {
    write(core, `${old}#[derive(Clone)]\npub struct B {\n    c: u8,\n}\nfn d() {\n    e();\n}\n`);
    assert.equal(now(), "");
    write(core, `${old.replace("one()", "d()")}fn d() {\n    e();\n}\n`);
    assert.equal(now(), "rights", "now a rule uses it");
    write(core, old);
    write("crates/core/src/may_create.rs", "pub fn may() {\n    yes();\n}\n");
    assert.equal(now(), "rights", "a file of its own is no addition to one");
  });
});

test("a comment or the name of a module decides nothing, and a picture or a new file may", () => {
  folder({
    "crates/store/src/lib.rs": "// Why\nmod a;\npub const X: i64 = 1;\n",
    "crates/store/src/schema.sql": "-- Why\nCREATE TABLE a (b);\n",
    "crates/host/src/guard.rs": "fn a() {}\n",
    "journeys/who-accepts.rs": "// Guards rights: x\n#[test]\nfn a() { assert!(b); }\n",
  }, ({ its, git, write, now }) => {
    assert.equal(now(), "");
    write("crates/store/src/lib.rs", "// Another reason\nmod a;\npub(crate) mod b;\npub const X: i64 = 1;\n");
    write("crates/store/src/schema.sql", "-- Another\n\nCREATE TABLE a (b);\n");
    assert.equal(now(), "");
    write("crates/store/src/lib.rs", "mod a;\npub const X: i64 = 2;\n");
    assert.equal(now(), "data");
    rmSync(join(its, "crates/host/src/guard.rs"));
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
    assert.equal(areasOf(changesOf(its, "HEAD~1", "HEAD")).join(","), ALL);
    execFileSync("chmod", ["+x", join(its, "crates/host/src/guard.rs")]);
    assert.equal(now(), "rights", "a change without lines");
  });
});

test("a word in the text or in a review can only add an area", () => {
  for (const [said, is] of [
    ["", ""], [undefined, ""], ["Strict: no", ""], ["It is strict: very", ""], ["Strict: data", "data"], ["Why\r\nStrict: rights, data\r\nmore", "data,rights"], ["**Strict:** start and data", "data,start"], ["- strict: Rights.", "rights"],
    ["Strict: everything", ALL], ["Strict: datta", ALL], ["Strict:", ""], ["Strict: no, only the page looks different", ""], ["Strict: no, but rights", "rights"],
  ]) assert.equal(saidStrict(said).join(","), is, String(said));
  assert.equal(saidStrict("Strict: data", "Strict: no", "Strict: start").join(","), "data,start");
});

test("each area has all programs whose mark says so, those that guard what starts an agent, and all of them are there", () => {
  const of = areas => guardsOfAreas(root, areas);
  for (const area of AREAS) assert(of([area]).length > 3, area);
  for (const name of of(AREAS)) assert(["journeys", "crates/runner/tests", "crates/host/tests", "crates/packs/tests"].some(folder => existsSync(join(root, folder, `${name}.rs`))), name);
  for (const file of hostTestsOfAreas(root, AREAS)) assert(existsSync(join(root, file)), file);
  assert(of(["rights"]).includes("let-a-bot-merge") && of(["start"]).includes("closed-room") && of(["data"]).includes("killed-host"));
  assert(hostTestsOfAreas(root, ["rights"]).includes("web/tests/host/stranger.spec.ts") && hostTestsOfAreas(root, ["start"]).includes("web/tests/host/one-tap.spec.ts"));
  assert.deepEqual(guardsOfAreas(root, []), []);
  folder({ "journeys/a.rs": "// Guards data: x\n#[test]\nfn a() {}\n", "journeys/b.rs": "// Guards nothing\n#[test]\nfn a() {}\n", "journeys/new.rs": "#[test]\nfn a() {}\n", "journeys/helper.rs": "fn a() {}\n", "web/tests/host/a.spec.ts": "// Guards data: x\ntest('a', () => {});\n" }, ({ its, write }) => {
    const more = guardsOfAreas(its, ["data"]).filter(name => !of(["data"]).includes(name));
    assert.deepEqual(more, ["a", "new"], "nobody said yet what the new one guards");
    assert.deepEqual(hostTestsOfAreas(its, ["data"]), ["web/tests/host/a.spec.ts"]);
    write("journeys/a.rs", "// Guards data: x\n");
    assert(!guardsOfAreas(its, ["data"]).includes("a"));
  });
});
