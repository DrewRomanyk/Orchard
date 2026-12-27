// node --test scripts/repeat.test.mjs
// Which tests repeat.mjs finds new or changed, in a repository of its own.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { changedPageTests, changedRustTests, testsOfPages } from "./repeat.mjs";

let root;
const git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", "-c", "commit.gpgSign=false", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" });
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
  return changedPageTests(root, "HEAD", SPEC);
};

test("a line inside a test of the page counts for it, and any other for its whole file", () => {
  commit(SPEC, PAGE);
  assert.deepEqual(changedPageTests(root, "HEAD", SPEC), []);
  assert.deepEqual(page("toBe(1)", "toBe(3)"), ["tests/browser/a.spec.ts:5"]);
  assert.deepEqual(page('  await page.goto("/");\n', ""), ["tests/browser/a.spec.ts:5"], "a line is gone");
  assert.deepEqual(page("toBe(2)", "toBe(3)"), ["tests/browser/a.spec.ts:12"]);
  assert.deepEqual(page("const phone", '\ntest("new", async () => {\n  a();\n});\n\nconst phone'), ["tests/browser/a.spec.ts:4"]);
  assert.deepEqual(page("360", "300"), ["tests/browser/a.spec.ts"]);
  assert.deepEqual(page('"light", ', ""), ["tests/browser/a.spec.ts"]);
  assert.deepEqual(page("const phone = 360;\n", ""), ["tests/browser/a.spec.ts"], "a line outside is gone");
  assert.deepEqual(page('import { a } from "./a.ts";', 'import {\n  a, b,\n} from "./a.ts";\n// Why'), []);
  assert.deepEqual(page(/test\("one"[^]*?\n\}\);\n/.exec(PAGE)[0], ""), [], "a whole test is gone");
  write("web/tests/browser/new.spec.ts", PAGE);
  assert.deepEqual(changedPageTests(root, "HEAD", "web/tests/browser/new.spec.ts"), ["tests/browser/new.spec.ts"]);
  assert.deepEqual(changedPageTests(root, "HEAD", "web/tests/browser/gone.spec.ts"), []);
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
    return changedRustTests(root, packages(), "HEAD", "crates/a/src/inner.rs");
  };
  assert.deepEqual(changed("code(), LIMIT", "LIMIT, code()"), ["crates/a/src/lib.rs inner::tests::one"]);
  assert.deepEqual(changed("multi_thread", "current_thread"), ["crates/a/src/lib.rs inner::tests::two"]);
  assert.deepEqual(changed("    1\n", "    2\n"), []);
  assert.deepEqual(changed("LIMIT: u8 = 1", "LIMIT: u8 = 2"), ["crates/a/src/lib.rs inner::*"]);
});

test("in a program of tests a line outside of them counts for its whole file", () => {
  write("journeys/part.rs", "#[test]\nfn there() {}\n");
  commit("journeys/way.rs", "mod part;\n\nfn help() {}\n\n#[test]\nfn works() {\n    help();\n}\n");
  const changed = () => changedRustTests(root, packages(), "HEAD", "journeys/way.rs");
  write("journeys/way.rs", "mod part;\n\nfn help() {}\n\n#[test]\nfn works() {\n    help();\n    help();\n}\n");
  assert.deepEqual(changed(), ["journeys/way.rs works"]);
  write("journeys/way.rs", "mod part;\n\nfn help() {\n    print();\n}\n\n#[test]\nfn works() {\n    help();\n}\n");
  assert.deepEqual(changed(), ["journeys/way.rs *"]);
});

test("a changed part of the page needs the tests that have its name", () => {
  for (const name of ["hand-over", "home"]) write(`web/tests/browser/${name}.spec.ts`, "");
  const of = (...files) => testsOfPages(root, files);
  assert.deepEqual(of("web/src/screens/HandOver.tsx", "web/src/screens/Home.tsx", "web/src/screens/Left.tsx", "web/src/api/home.ts"),
    ["web/tests/browser/hand-over.spec.ts", "web/tests/browser/home.spec.ts"]);
});
