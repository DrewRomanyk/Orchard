// node --test scripts/check.test.mjs
// What check.mjs would run on each system. It really runs nothing here.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL("../", import.meta.url));
let root;
const git = (...args) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", "-c", "commit.gpgSign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: root, encoding: "utf8", stdio: "pipe" });

/** A copy of what stands in this folder now, so that a test can change a file. */
before(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "orchard-check-")));
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: here, encoding: "utf8", maxBuffer: 1 << 28 }).split("\0").filter(Boolean);
  for (const file of new Set(files.map(file => file.split("/")[0]))) {
    if (["node_modules", "target"].includes(file)) continue;
    cpSync(join(here, file), join(root, file), { recursive: true, filter: from => !/\/(node_modules|target|dist|\.generated)$/.test(from) });
  }
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "--message", "Before");
});
after(() => rmSync(root, { recursive: true }));

function list(system, ...args) {
  const as = `data:text/javascript,Object.defineProperty(process, "platform", { value: "${system}" })`;
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", as, "scripts/check.mjs", "--list", ...args], { cwd: root, encoding: "utf8" });
  const [steps, leftOut = ""] = stdout.split("\nLeft out, so this is not the whole suite:\n");
  return { status, stderr, said: stdout, leftOut, steps: Object.fromEntries([...steps.matchAll(/^would run {2}(.+?): (?=\S*(?:node|cargo|uv|env|pnpm) )(.+)$/gm)].map(([, name, command]) => [name, command])) };
}
/** With a file that differs, and as it was again afterwards. */
function changed(system, ...files) {
  for (const file of files) appendFileSync(join(root, file), "\n");
  try {
    return list(system, "--changed", "HEAD");
  } finally {
    git("checkout", "--quiet", ".");
  }
}

test("a Mac's part has the marked tests, the compiler and Safari's engine, and counts what it leaves out", () => {
  const { steps, leftOut, status } = list("darwin", "--mac");
  assert.equal(status, 0);
  assert.match(steps["Rust: the Mac's part"], / --mac -- --workspace --lib .*--test killed-host /);
  assert.doesNotMatch(steps["Rust: the Mac's part"], /--test (one-tap|answer-once) /);
  assert.match(steps["Rust: lint"], /--workspace --all-targets/);
  assert.match(steps["Browser: test:panel --grep @mac"], /@mac$/);
  assert.deepEqual([steps["Rust: the tests"], steps.Web, steps.Contracts], [undefined, undefined, undefined]);
  assert.match(leftOut, /About \d{3,} tests of Rust that have no mark[^]* one-tap \d+/);
  for (const name of ["Contracts", "Web", "Skill pack", "The own tests of the kinds"]) assert(leftOut.includes(name), name);
});

test("only a Mac runs its part, and never together with another choice", () => {
  assert.equal(list("linux", "--mac").status, 2);
  assert.equal(list("darwin", "--mac", "--changed").status, 2);
  assert.equal(list("darwin", "--mac", "--browser").status, 2);
});

test("without a choice a computer runs everything, and Linux names what only a Mac can", () => {
  const [mac, linux] = ["darwin", "linux"].map(system => list(system));
  for (const { steps } of [mac, linux]) assert.doesNotMatch(steps["Rust: the tests"], /--mac|--without/);
  assert(mac.steps["Browser: test:panel"] && !mac.leftOut.includes("The Mac's part"));
  assert.match(linux.leftOut, /^ *The Mac's part\. On a Mac: .*check\.mjs --mac$/m);
});

test("a change of what differs on a Mac is told on Linux, and a Mac runs that part too", () => {
  const files = ["journeys/run-through-a-plugin.rs", "journeys/answer-once.rs"];
  const linux = changed("linux", ...files);
  assert.match(linux.said, /^Because of journeys\/run-through-a-plugin\.rs, this change also needs the Mac's part, .*check\.mjs --mac$/m);
  assert.match(linux.leftOut, /The Mac's part, which this change needs/);
  assert.equal(linux.steps["Rust: the Mac's part"], undefined);
  const { steps, said } = changed("darwin", ...files);
  assert.match(said, /belongs behind the lock/);
  assert.match(steps["Rust: the tests"], /--test run-through-a-plugin --test answer-once|--test answer-once --test run-through-a-plugin/);
  assert.match(steps["Rust: the Mac's part"], / --mac -- .*--test killed-host /);
  assert.doesNotMatch(steps["Rust: the Mac's part"], /run-through-a-plugin/, "it runs already");
  assert(steps["Browser: test:panel --grep @mac"]);
});

test("another change needs no Mac, and nobody says it does", () => {
  for (const system of ["darwin", "linux"]) {
    const { steps, said } = changed(system, "journeys/answer-once.rs");
    assert.deepEqual([steps["Rust: the Mac's part"], /needs the Mac's part|this change needs/.test(said)], [undefined, false], system);
  }
});
