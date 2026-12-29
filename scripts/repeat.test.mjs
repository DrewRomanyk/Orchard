// Guards nothing
// node --test scripts/repeat.test.mjs
// Which tests repeat.mjs finds new or changed, in a repository of its own.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { broughtBy, changedPageTests, changedRustTests, eachChanged, MOST_REPEATED, repeatsOfJoining, testsOfPages } from "./repeat.mjs";

let root;
const git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", "-c", "commit.gpgSign=false", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" });
const head = () => git("rev-parse", "HEAD").trim();
const write = (file, text) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "orchard-repeat-")));
  git("init", "--quiet");
});
afterEach(() => rmSync(root, { recursive: true }));
function commit(file, text) {
  write(file, text);
  git("add", ".");
  git("commit", "--quiet", "--message", "Before");
}

const PAGE = `import { a } from "./a.ts";

const phone = 360;

test("one", async ({ page }) => {
  await page.goto("/");

  expect(1).toBe(1);
});

for (const color of ["light", "dark"]) {
  test(\`two, \${color}\`, async () => {
    expect(2).toBe(2);
  });
}
`;
const SPEC = "web/tests/browser/a.spec.ts";
/** What repeats after `PAGE` with this change. */
const page = (from, to) => {
  assert(PAGE.includes(from));
  write(SPEC, PAGE.replace(from, to));
  return changedPageTests(root, [head()], SPEC);
};

test("a line inside a test of the page counts for it, and one that belongs to no name for its whole file", () => {
  commit(SPEC, PAGE);
  assert.deepEqual(changedPageTests(root, [head()], SPEC), []);
  assert.deepEqual(page("toBe(1)", "toBe(3)"), ["tests/browser/a.spec.ts:5"]);
  assert.deepEqual(page('  await page.goto("/");\n', ""), ["tests/browser/a.spec.ts:5"], "a line is gone");
  assert.deepEqual(page("toBe(2)", "toBe(3)"), ["tests/browser/a.spec.ts:12"]);
  assert.deepEqual(page("const phone", '\ntest("new", async () => {\n  a();\n});\n\nconst phone'), ["tests/browser/a.spec.ts:4"]);
  assert.deepEqual(page('"light", ', ""), ["tests/browser/a.spec.ts:12"], "the loop around it");
  assert.deepEqual(page("const phone = 360;\n", "test.slow();\n"), ["tests/browser/a.spec.ts"], "a line for all of them");
  assert.deepEqual(page('import { a } from "./a.ts";', 'import {\n  a, b,\n} from "./a.ts";\n// Why'), []);
  assert.deepEqual(page(/test\("one"[^]*?\n\}\);\n/.exec(PAGE)[0], ""), [], "a whole test is gone");
  write("web/tests/browser/new.spec.ts", PAGE);
  assert.deepEqual(changedPageTests(root, [head()], "web/tests/browser/new.spec.ts"), ["tests/browser/new.spec.ts"]);
  assert.deepEqual(changedPageTests(root, [head()], "web/tests/browser/gone.spec.ts"), []);
});

const HELPED = `const wide = 1280;
const sizes = [
  wide,
];
let calls = 0;

function open(page) {
  return page.goto("/");
}
export const seen = async (page) => {
  await open(page);
};
const { a, b } = made();

test("opens", async ({ page }) => {
  await open(page);
});

for (const size of sizes) {
  test(\`is \${size} wide\`, async () => {
    expect(1).toBe(1);
  });
}

test("sees", async ({ page }) => {
  await seen(page);
});

test("alone", async () => {
  expect(reopen).toBe(1);
});
`;

test("a function or a value of a file counts for the tests that name it, also through another one", () => {
  commit(SPEC, HELPED);
  const at = title => `tests/browser/a.spec.ts:${HELPED.split("\n").findIndex(line => line.includes(title)) + 1}`;
  const changed = (from, to, more = text => text) => {
    assert(HELPED.includes(from));
    write(SPEC, more(HELPED.replace(from, to)));
    return changedPageTests(root, [head()], SPEC);
  };
  assert.deepEqual(changed('goto("/")', 'goto("/a")'), [at('"opens"'), at('"sees"')], "one uses it through another one, and a longer name is another one");
  assert.deepEqual(changed("await open(page);\n};", "await  open(page);\n};"), [at('"sees"')]);
  assert.deepEqual(changed("1280", "1000"), [at("`is ")], "the loop around the test names it, through another value");
  assert.deepEqual(changed("];", "].reverse();"), [at("`is ")], "its last line belongs to it");
  assert.deepEqual(changed("calls = 0", "calls = 1"), [], "nothing names it");
  assert.deepEqual(changed("made()", "made(1)"), ["tests/browser/a.spec.ts"], "it has several names");
  const all = text => `${text}\ntest.beforeEach(async ({ page }) => {\n  await open(page);\n});\n`;
  commit(SPEC, all(HELPED));
  assert.deepEqual(changed('goto("/")', 'goto("/a")', all), ["tests/browser/a.spec.ts"], "what runs before each test uses it");
});

const RUST = `use std::fs;

pub fn code() -> u8 {
    1
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIMIT: u8 = 1;

    #[test]
    fn one() {
        assert_eq!(code(), LIMIT);
    }

    /// Why.
    #[tokio::test(flavor = "multi_thread")]
    async fn two() {
        assert!(true);
    }
}
`;
const packages = () => [{ name: "a", targets: [
  { name: "a", kind: ["lib"], src_path: join(root, "crates/a/src/lib.rs") }, { name: "way", kind: ["test"], src_path: join(root, "journeys/way.rs") },
] }];

test("a test of Rust has the name that cargo gives it, and other code of a library counts for none", () => {
  write("crates/a/src/lib.rs", "mod inner;\n");
  commit("crates/a/src/inner.rs", RUST);
  const changed = (from, to) => {
    assert(RUST.includes(from));
    write("crates/a/src/inner.rs", RUST.replace(from, to));
    return changedRustTests(root, packages(), [head()], "crates/a/src/inner.rs");
  };
  assert.deepEqual(changed("code(), LIMIT", "LIMIT, code()"), ["crates/a/src/lib.rs inner::tests::one"]);
  assert.deepEqual(changed("multi_thread", "current_thread"), ["crates/a/src/lib.rs inner::tests::two"]);
  assert.deepEqual(changed("    1\n", "    2\n"), []);
  assert.deepEqual(changed("LIMIT: u8 = 1", "LIMIT: u8 = 2"), ["crates/a/src/lib.rs inner::tests::one"]);
  assert.deepEqual(changed("    use super::*;\n", "    use super::*;\n\n    #[derive(Debug)]\n    struct Part;\n"), ["crates/a/src/lib.rs inner::*"], "a type can matter without its name");
});

test("what a change brings has a place for each test, also for one that nobody can read or that is skipped", () => {
  commit(SPEC, PAGE);
  commit("journeys/way.rs", "#[test]\nfn old() {}\n");
  const of = (file, text) => (write(file, text), broughtBy(root, packages(), [head()], file)), NEW = "web/tests/browser/new.spec.ts", WAY = "journeys/way.rs";
  assert.deepEqual([of(SPEC, PAGE), of(WAY, "#[test]\nfn old() {}\n"), broughtBy(root, packages(), [head()], "web/tests/browser/gone.spec.ts")], [[], [], []]);
  assert.deepEqual(of(SPEC, PAGE.replace("toBe(1)", "toBe(3)")), ["tests/browser/a.spec.ts:5"]);
  // Of a whole file nobody says what this computer does not even list, so each that can be read stands beside it.
  const ofNew = (...lines) => ["tests/browser/new.spec.ts", ...lines.map(line => `tests/browser/new.spec.ts:${line}`)];
  for (const [text, ...lines] of [['test("one", () => {});\n', 1], ['test("one", () => {});\ntest.skip("two", () => {});\n', 1], ["for (const how of [1, 2]) test(`x ${how}`, () => {});\n"],
    ['test("one", () => {});\nif (process.platform === "darwin") {\n  test("two", () => {});\n}\n', 1, 3]]) assert.deepEqual(of(NEW, text), ofNew(...lines), text);
  assert.deepEqual(of(SPEC, `${PAGE}test.skip("three", () => {});\n`), ["tests/browser/a.spec.ts", "tests/browser/a.spec.ts:5", "tests/browser/a.spec.ts:12"]);
  assert.deepEqual(of(WAY, "#[test]\nfn old() {}\n\n#[test]\n#[ignore]\nfn asleep() {}\n"), ["journeys/way.rs asleep"]);
  assert.deepEqual(of(WAY, "#[test]\nfn new() {}\n\n#[test]\n#[ignore]\nfn asleep() {}\n"), ["journeys/way.rs *", "journeys/way.rs new", "journeys/way.rs asleep"]);
  assert.deepEqual(of(WAY, "#[test]\nfn new() {}\nmany!(others);\n"), ["journeys/way.rs *", "journeys/way.rs new"]);
  // One without a test that can be read is a program with those of a macro, or helps others and has none.
  assert.deepEqual([of(WAY, "many!(others);\n"), of("crates/a/src/lib.rs", "pub fn a() {}\n")], [["journeys/way.rs *"], []]);
  write(WAY, "many!(others);\n");
  assert.deepEqual(changedRustTests(root, packages(), [head()], WAY), [], "a check repeats what it did before");
  commit(WAY, "many!(others);\n");
  assert.deepEqual(of(WAY, "many!(others);\n"), []);
});

test("a program in another language inside of a test counts, also where it looks like an import or a comment", () => {
  const python = said => `use std::fs;\n\nconst AGENT: &str = r#"\nimport os, sys\nwait = 5\n"#;\n\n#[test]\nfn floods() {\n    room(r#"\n        import time\n        # Why\n        until = time.time() + ${said}\n    "#);\n}\n\n#[test]\nfn asks() {\n    run(AGENT);\n}\n`;
  commit("journeys/way.rs", python(8));
  const changed = (text) => {
    write("journeys/way.rs", text);
    return changedRustTests(root, packages(), [head()], "journeys/way.rs");
  };
  assert.deepEqual(changed(python(1)), ["journeys/way.rs floods"]);
  assert(changed(python(8).replace("wait = 5", "wait = 1")).length > 0);
  for (const [from, to] of [["import time", "import other as time"], ["import os", "import io"], ["# Why", "# How"], ["        until", "            until"], ["wait = 5", "    wait = 5"]]) assert(changed(python(8).replace(from, to)).length > 0, to);
  assert.deepEqual(changed(python(8).replace("use std::fs;", "use std::{\n    fs, io,\n};\n// Why")), []);
  const page = said => `import { a } from "./a.ts";\n\nconst program = \`\nimport { b } from "b"\nwait(${said})\n\`;\n\ntest("one", async () => {\n  a(program);\n});\n\ntest("two", async () => {\n  a();\n});\n`;
  commit(SPEC, page(5));
  write(SPEC, page(1));
  assert(changedPageTests(root, [head()], SPEC).length > 0);
});

test("a text belongs to its test to the last quote, whatever stands in it", () => {
  // At the left edge, so that nothing but the quotes says where it ends.
  const program = '5" wide\nfor (const one of all) {\nsay(one);\n}\n\nsay("done");\nfn like_a_test() {}\n';
  const rust = (said, quote = "'\"'") => `const PLACES: &str = r#"one;\n${said}"#;\n\nfn quotes() -> char {\n    ${quote}\n}\n\n#[test]\nfn asks() {\n    run(PLACES, quotes());\n}\n\n#[test]\nfn writes() {\n    let text = "one;\n${said.replaceAll('"', '\\"')}";\n    run(text);\n}\n\n#[test]\nfn other() {\n    run("}\n");\n\n    run();\n}\n`;
  const page = said => `const quote = /[\`"]/;\n\nconst PLACES = \`one;\n${said}\`;\n\ntest("asks", async () => {\n  run(PLACES);\n});\n\ntest("writes", async () => {\n  run(\`\n\n\${of.map(one => \`{\n\${one}\`)}\n${said}\`);\n});\n\ntest("other", async () => {\n  run();\n\n  run();\n});\n`;
  commit("journeys/way.rs", rust(program));
  commit(SPEC, page(program));
  const changed = (inRust, inPage) => {
    write("journeys/way.rs", inRust);
    write(SPEC, inPage);
    return [changedRustTests(root, packages(), [head()], "journeys/way.rs").map(one => one.split(" ")[1]), changedPageTests(root, [head()], SPEC).map(one => /"(\w+)"/.exec(inPage.split("\n")[one.split(":")[1] - 1])[1])];
  };
  for (const [what, from, to] of [["a bracket that moves", '}\n\nsay("done");\n', '\nsay("done");\n}\n'], ["a blank line", "\n\n", "\n"], ["how deep it stands", "say(one)", "  say(one)"], ["a space at the end", "say(one);", "say(one); "], ["a tab", "say(one)", "\tsay(one)"], ["what looks like a comment", "say(one);", "say(one);\n// x"]]) {
    const next = program.replace(from, to);
    assert.deepEqual(changed(rust(next), page(next)), [["asks", "writes"], ["asks", "writes"]], what);
  }
  assert.deepEqual(changed(rust(program).replace("    run(\"}\n\");\n\n", "    run(\"}\n\");\n"), page(program).replace("  run();\n\n", "  run();\n")), [[], []], "a blank line of the code");
});

test("a value counts for the tests that name it wherever it stands, and one with a second name for all of them", () => {
  const page = (life, more = "") => `test("one", () => run(1));\nconst LIFE = ${life};\n\ntest("two", async () => {\n  wait(LIFE);\n});\n\nconst A = ["1", 2];\n${more}\ntest("three", async () => {\n  run(\`\n\`);\n});\n\ntest("four", async () => {\n  wait(A);\n});\n`;
  commit(SPEC, page(5));
  const changed = (text) => {
    write(SPEC, text);
    return changedPageTests(root, [head()], SPEC).map(one => /"(\w+)"/.exec(text.split("\n")[one.split(":")[1] - 1])?.[1] ?? "all");
  };
  assert.deepEqual(changed(page(1)), ["two"]);
  assert.deepEqual(changed(page(5).replace('"1", 2', '"1", 3')), ["four"]);
  for (const more of ["B = 5", "B: () => number = () => 5", "B: { a: number; b: number } = { a: 1, b: 5 }", "{ B } = make(5)", "[B] = make(5)", "B: 5"]) {
    for (const first of ["A = 1", "A = `\none, two\n`", "A = [1, 2]", "A = {\n  a: 1,\n}"]) {
      const declared = `const Z${first}, ${more};\n`;
      commit(SPEC, page(5, declared));
      assert.deepEqual(changed(page(5, declared.replace("5", "1"))), ["all"], declared);
    }
  }
  for (const alone of ["const B = 5; // one, two\n", "const B = f('a, b', /a, [,]/, 5);\n", "const B: Map<string, number> = new Map([[1, 5]]);\n", "function B(a, b) {\n  return 5;\n}\n"]) {
    commit(SPEC, page(5, alone));
    assert.deepEqual(changed(page(5, alone.replace("5", "1"))), [], `${alone} no test names it`);
  }
});

test("what helps the tests of a library counts, however their module is marked, and also without one", () => {
  const tests = "#[test]\nfn one() {\n    help();\n}\n\nfn help() {\n    wait(LIFE);\n}\n\n#[test]\nfn two() {}\n", life = "const LIFE: u8 = 3;\n";
  const library = mark => `pub fn code() -> u8 {\n    1\n}\n\n${mark ? `${mark}mod tests {\n${(life + tests).replaceAll(/^(?=.)/gm, "    ")}}\n` : tests + life}`;
  for (const mark of ["#[cfg(test)]\n", "#[cfg(all(test, unix))]\n", "#[cfg(test)]\npub(crate) ", '#[cfg(all(test, target_os = "linux"))]\n#[allow(dead_code)]\n', ""]) {
    const text = library(mark);
    commit("crates/a/src/lib.rs", text);
    const changed = (from, to) => {
      write("crates/a/src/lib.rs", text.replace(from, to));
      return changedRustTests(root, packages(), [head()], "crates/a/src/lib.rs");
    };
    assert.deepEqual(changed("LIFE: u8 = 3", "LIFE: u8 = 4"), [`crates/a/src/lib.rs ${mark && "tests::"}one`], mark);
    const helped = text.replace("help();", "above();"), above = "#[cfg(test)]\nfn above() {}\n\n";
    commit("crates/a/src/lib.rs", above + helped);
    write("crates/a/src/lib.rs", above.replace("{}", "{\n    wait();\n}") + helped);
    assert.deepEqual(changedRustTests(root, packages(), [head()], "crates/a/src/lib.rs"), [`crates/a/src/lib.rs ${mark && "tests::"}one`], `${mark} a helper above the tests`);
    commit("crates/a/src/lib.rs", text);
    assert.deepEqual(changed("{\n    1\n", "{\n    2\n"), [], `${mark} other code counts for none`);
  }
});

test("in a program of tests a function counts for those that name it, and a line without a name for its whole file", () => {
  write("journeys/part.rs", "#[test]\nfn there() {}\n");
  commit("journeys/way.rs", "mod part;\n\nfn help() {}\n\n#[test]\nfn works() {\n    help();\n}\n");
  const changed = () => changedRustTests(root, packages(), [head()], "journeys/way.rs");
  write("journeys/way.rs", "mod part;\n\nfn help() {}\n\n#[test]\nfn works() {\n    help();\n    help();\n}\n");
  assert.deepEqual(changed(), ["journeys/way.rs works"]);
  write("journeys/way.rs", "mod part;\n\nfn help() {\n    print();\n}\n\n#[test]\nfn works() {\n    help();\n}\n");
  assert.deepEqual(changed(), ["journeys/way.rs works"]);
  const block = more => `struct Desk;\nimpl Desk {\n    fn open(&self) {${more}}\n}\n#[test]\nfn works() {\n    made().open();\n}\n`;
  commit("journeys/way.rs", block(""));
  write("journeys/way.rs", block(" print() "));
  assert.deepEqual(changed(), ["journeys/way.rs works"], "nobody can say who uses what stands in a block of a type");
});

test("a joint commit repeats what joining changed, and what no pull request repeated as far as that fits", () => {
  const each = (many, says = "1") => Array.from({ length: many }, (_, at) => `test("${at}", async () => {\n  expect(${says}).toBe(1);\n});\n`).join("\n");
  const file = name => `web/tests/browser/${name}.spec.ts`, big = MOST_REPEATED + 1;
  write(file("big"), each(big));
  commit(file("both"), each(3));
  const base = git("rev-parse", "HEAD").trim(), names = ["few", "many", "both", "big"].map(file);
  const pull = (changes) => {
    git("checkout", "--quiet", "--detach", base);
    for (const [name, text] of Object.entries(changes)) commit(file(name), text);
    return git("rev-parse", "HEAD").trim();
  };
  const one = pull({ few: each(2).replaceAll('test("', 'test("few '), both: each(3).replace("(1)", "(2)") }), two = pull({ big: each(big, "2"), both: each(3).replace(/\(1\)(?=[^(]*$)/, "(3)") });
  git("checkout", "--quiet", "--detach", base);
  git("merge", "--quiet", "--no-ff", "--message", "Join one", one);
  git("merge", "--quiet", "--no-ff", "--message", "Join two", two);
  const of = (...proven) => Object.fromEntries(repeatsOfJoining(root, packages(), base, proven, names.filter(name => name !== file("many"))).map(({ file, page, missed }) => [/(\w+)\.spec/.exec(file)[1], [page.length, missed.length]]));
  assert.deepEqual(of(one, two), {}, "each test ran like that in a pull request");
  assert.deepEqual(of(two), { few: [1, 0], both: [1, 0] }, "what the first one brings, whose file is new");
  assert.deepEqual(of(), { few: [1, 0], both: [2, 0], big: [MOST_REPEATED - 4, big - MOST_REPEATED + 4 + 1] }, "as many as fit, and the small files first. The last one stands for what nobody can read there");
  assert.deepEqual(of(base, "0".repeat(40)), of(), "only the check of one that is joined here counts");
  commit(file("big"), each(big, "2").replace("(2)", "(4)"));
  assert.deepEqual(of(one, two), { big: [1, 0] }, "a repair in the joint branch itself");
  assert.deepEqual(of().big, [MOST_REPEATED - 3, big - MOST_REPEATED + 3 + 1], "what joining changed always repeats");
});

test("a new test is repeated first, then one whose own lines differ, and last one that only uses what changed", () => {
  const body = (name, says) => `test("${name}", async () => {\n  expect(helper()).toBe(${says});\n});\n`;
  const helper = says => `const helper = () => ${says};\n`, others = Array.from({ length: MOST_REPEATED }, (_, at) => body(`old ${at}`, 1)).join("\n");
  commit(SPEC, `${helper(1)}\n${body("own", 1)}\n${others}`);
  const base = head();
  commit(SPEC, `${helper(2)}\n${others}\n${body("own", 2)}\n${body("new", 1)}`);
  const names = (places) => { const lines = readFileSync(join(root, SPEC), "utf8").split("\n"); return places.map(one => /"(.+?)"/.exec(lines[one.split(":")[1] - 1])[1]); };
  const each = eachChanged(root, packages(), [base], SPEC);
  assert.deepEqual([names(each.map(one => one.place)).slice(0, 3), each.slice(0, 3).map(one => one.how)], [["new", "own", "old 0"], ["new", "own", "around"]]);
  const pull = head();
  git("checkout", "--quiet", "--detach", base);
  git("merge", "--quiet", "--no-ff", "--message", "Join", pull);
  const [{ page, missed }] = repeatsOfJoining(root, packages(), base, [], [SPEC]);
  assert(["new", "own"].every(name => names(page).includes(name)) && page.length === MOST_REPEATED, page.join(" "));
  assert.deepEqual(names(missed.slice(0, 2)), [`old ${MOST_REPEATED - 2}`, `old ${MOST_REPEATED - 1}`], "and the others have their names");
  assert.deepEqual(missed.slice(2), [SPEC.slice("web/".length)], "and so has the file, in which can stand what this cannot read");
  // Also across files, although the small ones come first by themselves.
  const small = "web/tests/browser/small.spec.ts";
  git("checkout", "--quiet", "--detach", base);
  commit(small, `${helper(1)}\n${body("uses", 1)}`);
  const both = head();
  commit(small, `${helper(2)}\n${body("uses", 1)}`);
  commit(SPEC, Array.from({ length: MOST_REPEATED }, (_, at) => body(`new ${at}`, 3)).join("\n"));
  const second = head();
  git("checkout", "--quiet", "--detach", both);
  git("merge", "--quiet", "--no-ff", "--message", "Join", second);
  const of = Object.fromEntries(repeatsOfJoining(root, packages(), both, [], [small, SPEC]).map(one => [one.file, [one.page.length, one.missed.length]]));
  assert.deepEqual(of, { [small]: [0, 2], [SPEC]: [1, 0] }, "all of one file have one place, and what is missed names the file too");
});

test("a test that merely moved is not repeated, also into another file, unless something decides there how it runs", () => {
  const one = 'test("moves", async () => {\n  expect(1).toBe(1);\n});\n', other = 'test("stays", async () => {\n  expect(2).toBe(2);\n});\n';
  commit(SPEC, `${one}\n${other}`);
  const before = head(), next = "web/tests/browser/moved.spec.ts";
  commit(SPEC, other);
  commit(next, one);
  const of = file => changedPageTests(root, [before], file);
  assert.deepEqual([of(SPEC), of(next)], [[], []]);
  commit(next, `test.beforeEach(async () => {});\n${one}`);
  assert.equal(of(next).length, 1);
  commit(next, one.replaceAll("1", "3"));
  assert.equal(of(next).length, 1);
  // The same words with another meaning, and a copy.
  commit(next, one);
  commit(SPEC, `${one}\n${other}`);
  assert.equal(of(next).length, 1, "it stands at its old place too");
  commit(SPEC, other);
  const elsewhere = "web/tests/host/moved.spec.ts";
  commit(elsewhere, one);
  assert.equal(of(elsewhere).length, 1, "another folder has other settings");
  const uses = from => `import { expect, test } from "${from}";\nimport { unused } from "./${from.length}.ts";\n\n${one}`;
  commit(next, "");
  commit(SPEC, `${uses("./orchard.ts")}\n${other}`);
  const old = head();
  commit(SPEC, other);
  commit(next, uses("./orchard.ts").replace("unused", "another"));
  assert.deepEqual(changedPageTests(root, [old], next), []);
  commit(next, `import "./setup.ts";\n${uses("./orchard.ts")}`);
  assert.equal(changedPageTests(root, [old], next).length, 1, "a file without names runs too");
  // What stands in a comment is no name and no quote.
  const said = from => `import {\n  expect, // don't\n  test, // the (last\n} from "${from}";\n\n${one}`;
  commit(next, "");
  commit(SPEC, `${said("./orchard.ts")}\n${other}`);
  const spoken = head();
  commit(SPEC, other);
  for (const [from, times] of [["./orchard.ts", 0], ["./other.ts", 1]]) {
    commit(next, said(from));
    assert.equal(changedPageTests(root, [spoken], next).length, times, from);
  }
  commit(next, uses("./other.ts"));
  assert.equal(changedPageTests(root, [old], next).length, 1, "the same names come from another file");
});

test("a test of Rust that moved is not repeated only if it means the same there", () => {
  const one = "#[test]\nfn moves() {\n    assert!(ready());\n}\n", other = "#[test]\nfn stays() {}\n", [from, to] = ["one", "two"].map(name => `crates/a/tests/${name}.rs`);
  const all = [{ name: "a", targets: ["one", "two"].map(name => ({ name, kind: ["test"], src_path: join(root, `crates/a/tests/${name}.rs`) })) }];
  const moved = (before, after = before) => {
    commit(from, `${before}\n${one}\n${other}`);
    commit(to, "");
    const base = head();
    commit(from, other);
    commit(to, `${after}\n${one}`);
    return changedRustTests(root, all, [base], to).length;
  };
  assert.deepEqual([moved("use b::ready;"), moved("use b::*;")], [0, 0]);
  assert.deepEqual([moved("use b::ready;", "use c::ready;"), moved("use b::*;", "use c::*;"), moved("use b::Ready;", "use c::Ready;"), moved("use b::Ready as _;", "use c::Ready as _;"), moved("use super::ready;"), moved("use crate::{ready};")], [1, 1, 1, 1, 1, 1]);
});

test("a file with one test that can be read has a place for the others too", () => {
  const file = "web/tests/browser/one.spec.ts";
  commit(file, "");
  const base = head();
  commit(file, 'test("one", async () => {});\nfor (const name of ["a", "b"]) test(name, async () => {});\n');
  assert.deepEqual(changedPageTests(root, [base], file), ["tests/browser/one.spec.ts"]);
});

test("a changed part of the page needs the tests that have its name", () => {
  for (const name of ["hand-over", "home"]) write(`web/tests/browser/${name}.spec.ts`, "");
  const of = (...files) => testsOfPages(root, files);
  assert.deepEqual(of("web/src/screens/HandOver.tsx", "web/src/screens/Home.tsx", "web/src/screens/Left.tsx", "web/src/api/home.ts"),
    ["web/tests/browser/hand-over.spec.ts", "web/tests/browser/home.spec.ts"]);
});
