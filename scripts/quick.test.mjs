// node --test scripts/quick.test.mjs
// Which tests guard what a change touches, against the programs and the files that are really there.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { EVERY_TIME, GUARDS, GUARDS_OF_PAGE, guardsOf as guardsAmong, hostTestsThatSay, OTHERS, SLOW, testsOfHost } from "./quick.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const { packages } = JSON.parse(execFileSync("cargo", ["metadata", "--format-version=1", "--locked", "--no-deps"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 }));
const programs = packages.flatMap(one => one.targets).filter(one => one.kind[0] === "test").map(one => one.name);
const known = () => false, guardsOf = (files, isUnknown) => guardsAmong(files, isUnknown, programs);
const placed = [...Object.values(GUARDS).flat(), ...SLOW, ...OTHERS, ...EVERY_TIME];

test("each guard is there, so that a new name does not leave one out without a word", () => {
  for (const name of placed) assert(programs.includes(name), `${name} is no program of tests`);
  for (const name of GUARDS_OF_PAGE) assert(existsSync(`${root}web/tests/browser/${name}.spec.ts`), name);
  for (const file of testsOfHost(["crates/store/src/home.rs"])) assert(existsSync(root + file), file);
});

test("a program of tests that nobody gave a place runs with whatever has guards", () => {
  assert(guardsAmong(["crates/store/src/home.rs"], known, [...programs, "a-new-one"]).includes("a-new-one"));
  assert(!guardsOf(["crates/store/src/home.rs"], known).some(name => [...SLOW, ...OTHERS].includes(name)));
  assert.deepEqual(guardsAmong(["README.md"], known, ["a-new-one"]), []);
});

test("each file of Rust has guards, and one that nobody knows has all of them", () => {
  const all = programs.filter(name => ![...SLOW, ...OTHERS].includes(name)).sort();
  for (const file of ["mise.toml", "crates/host/src/something_new.rs", "crates/new/src/lib.rs", "contracts/new.json"]) assert.deepEqual(guardsOf([file], file => file === "mise.toml"), all, file);
  const files = execFileSync("git", ["ls-files", "crates"], { cwd: root, encoding: "utf8" }).split("\n").filter(file => /\/src\/.*\.rs$/.test(file));
  assert(files.length > 100);
  for (const file of files) assert(guardsOf([file], known).length > 0, file);
  assert.deepEqual(guardsOf(["docs/handoff.md", "crates/host/README.md", "web/src/App.tsx"], known), []);
});

test("a page that programs of tests read has these", () => {
  assert.deepEqual(guardsOf(["docs/decisions/005-join.md"], known), ["sign-in"]);
  assert.deepEqual(guardsOf(["docs/orchard.service"], known), GUARDS.data.toSorted());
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
  for (const name of ["core/src/artifact", "host/src/orchard/show", "store/src/artifacts", "packs/src/program"]) has(`crates/${name}.rs`, "merged-is-live");
  for (const name of ["program", "group"]) has(`crates/packs/src/${name}.rs`, "act-on-an-artifact");
  const both = guardsOf(["crates/runner/src/git/mod.rs", "crates/store/src/home.rs"], known);
  assert(both.includes("right-repository") && both.includes("sign-in"));
});

test("every change of the Host and of the store has the small tests that found something again and again", () => {
  for (const file of ["crates/host/src/orchard/feed.rs", "crates/host/src/panel.rs", "crates/store/src/home.rs"]) for (const name of EVERY_TIME) assert(guardsOf([file], known).includes(name), `${file} needs ${name}`);
  assert(!guardsOf(["crates/packs/src/lib.rs"], known).includes("right-repository"));
});

test("a change of the Host or the store asks a real Host what a stranger can do, and to answer in a thread", () => {
  assert.deepEqual(testsOfHost(["crates/host/src/door.rs", "web/tests/host/ask.spec.ts", "web/tests/host/orchard.ts"]), ["web/tests/host/ask.spec.ts", "web/tests/host/stranger.spec.ts", "web/tests/host/thread.spec.ts"]);
  assert.deepEqual(testsOfHost(["crates/store/src/home.rs"]), ["web/tests/host/stranger.spec.ts", "web/tests/host/thread.spec.ts"]);
  assert.deepEqual(testsOfHost(["crates/host/README.md"]), []);
  assert.deepEqual(testsOfHost(["crates/core/src/lib.rs"]), []);
});

test("a test against a real Host plays if it expects a text that a change takes off the page", () => {
  const tests = { ask: `await expect(you).toContainText("About Task: Cache the export");`, menu: "await page.getByRole('button', { name: /^Start fresh\\b/ }).click();", other: `getByText("Aboutness"); getByLabel("Name"); const kind = "about";` };
  const said = (...lines) => hostTestsThatSay(["--- a/web/src/x.tsx", "+++ b/web/src/x.tsx", ...lines].join("\n"), tests);
  // The change that turned main red on 2026-12-28, in the page and in its own test.
  assert.deepEqual(said(`-        <p className="text-sm">About <a href={x}><Inert text={message.about.title} /></a></p>`), ["ask"]);
  assert.deepEqual(said(`-  <p>About <a href={x}>{title}</a></p>`, `+  <p>About <Chip of={x} /></p>`), ["ask"], "the word stayed, and what follows did not");
  assert.deepEqual(said("-  await expect(last).toContainText(`About ${LATE}`);"), ["ask"]);
  assert.deepEqual(said(`-  <Button title="Start fresh">`), ["menu"]);
  // It only moved, is new, is no text of the page, or is one piece of a longer word.
  for (const lines of [["-<p>About <a>", "+  <p>About <a>"], ["+<p>About <a>"], [`-import { About } from "About";`], [`-  <p title="Bout" />`], ["-  const about = 1;"], [`-  <p>Bout</p>`]]) assert.deepEqual(said(...lines), [], lines.join());
});
