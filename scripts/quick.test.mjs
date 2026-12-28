// node --test scripts/quick.test.mjs
// Which tests guard what a change touches, against the programs and the files that are really there.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { GUARDS, GUARDS_OF_PAGE, guardsOf, SLOW, testsOfHost } from "./quick.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const { packages } = JSON.parse(execFileSync("cargo", ["metadata", "--format-version=1", "--locked", "--no-deps"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 }));
const known = () => false;

test("each guard is there, so that a new name does not leave one out without a word", () => {
  const programs = packages.flatMap(one => one.targets).filter(one => one.kind[0] === "test").map(one => one.name);
  for (const name of [...Object.values(GUARDS).flat(), ...SLOW]) assert(programs.includes(name), `${name} is no program of tests`);
  // Whoever adds one has to say here or there whether it guards something.
  const none = ["ask-and-hear", "follow-an-artifact", "hear-of-a-task", "hear-the-outcome", "kinds-that-come-along", "long_answers", "name-a-project", "name-an-entry", "real", "real-omnigent", "self_check"];
  assert.deepEqual(programs.filter(name => ![...Object.values(GUARDS).flat(), ...SLOW, ...none].includes(name)), []);
  for (const name of GUARDS_OF_PAGE) assert(existsSync(`${root}web/tests/browser/${name}.spec.ts`), name);
  assert(existsSync(`${root}web/tests/host/stranger.spec.ts`));
});

test("each file of Rust has guards, and one that nobody knows has all of them", () => {
  const all = [...new Set(Object.values(GUARDS).flat())].sort();
  for (const file of ["mise.toml", "crates/host/src/something_new.rs", "crates/new/src/lib.rs", "contracts/new.json"]) assert.deepEqual(guardsOf([file], file => file === "mise.toml"), all, file);
  const files = execFileSync("git", ["ls-files", "crates"], { cwd: root, encoding: "utf8" }).split("\n").filter(file => /\/src\/.*\.rs$/.test(file));
  assert(files.length > 100);
  for (const file of files) assert(guardsOf([file], known).length > 0, file);
  assert.deepEqual(guardsOf(["docs/handoff.md", "crates/host/README.md", "web/src/App.tsx"], known), []);
});

test("what touches the room, a right or somebody outside has the guards of that, and of each file its own", () => {
  const has = (file, ...names) => { for (const name of names) assert(guardsOf([file], known).includes(name), `${file} needs ${name}`); };
  has("crates/runner/src/lib.rs", "closed-room", "sandbox", "run-in-a-room", "only_gateway");
  has("crates/runner/src/git/mod.rs", "right-repository", "act-only-once");
  has("crates/core/src/lib.rs", "sign-in", "who-accepts", "one-tap", "ask-to-open");
  has("crates/store/src/requests_outside.rs", "act-without-asking", "who-accepts");
  has("crates/host/src/door.rs", "sign-in", "way_in");
  has("crates/host/src/orchard/runs.rs", "only_gateway", "closed-room", "paid-by-use", "killed-host", "sign-in");
  has("crates/host/src/bridge/mod.rs", "connected-tool");
  for (const name of ["lead", "beforehand", "first", "threads"]) has(`crates/host/src/orchard/${name}.rs`, "paid-by-use");
  for (const name of ["host/src/orchard/trials", "host/src/orchard/checks", "host/src/orchard/previews", "core/src/room"]) has(`crates/${name}.rs`, "room-on-the-disk");
  for (const name of ["program", "group"]) has(`crates/packs/src/${name}.rs`, "act-on-an-artifact");
  const both = guardsOf(["crates/runner/src/git/mod.rs", "crates/store/src/home.rs"], known);
  assert(both.includes("right-repository") && both.includes("sign-in"));
});

test("a change of the Host's own code asks what a stranger can do", () => {
  assert.deepEqual(testsOfHost(["crates/host/src/door.rs", "web/tests/host/ask.spec.ts", "web/tests/host/orchard.ts"]), ["web/tests/host/ask.spec.ts", "web/tests/host/stranger.spec.ts"]);
  assert.deepEqual(testsOfHost(["crates/core/src/lib.rs"]), []);
});
