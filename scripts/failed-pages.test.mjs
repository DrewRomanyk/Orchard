// Guards leaves: what others can read after a check, and what is taken away on the computer that ran it
// node --test scripts/failed-pages.test.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { DAYS, keep, say, take } from "./failed-pages.mjs";

const PAGES = "Browser-test-browser", DAY = 86_400_000, NOW = Date.UTC(2026, 11, 29, 6), COMMIT = "c".repeat(40);

/** Plays what Playwright leaves, in a folder that goes again. */
function inside(what) {
  const root = mkdtempSync(join(tmpdir(), "failed-pages-")), from = join(root, "test-results"), home = join(root, "kept");
  const write = (name, text = "x") => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  const all = (folder, below = "") => !existsSync(join(root, folder)) ? [] : readdirSync(join(root, folder, below), { withFileTypes: true })
    .flatMap(one => one.isDirectory() ? all(folder, join(below, one.name)) : [join(below, one.name)]).sort();
  try {
    mkdirSync(from);
    return what({ root, from, home, to: join(root, "to"), write, all });
  } finally {
    rmSync(root, { recursive: true });
  }
}
const run = (from, home, number, more) => keep(from, home, { commit: COMMIT, run: String(number), now: NOW, ...more });

test("a picture and a trace of a failed test are still there after two further checks of the same computer", () => inside(({ from, home, write, all }) => {
  for (const file of ["test-failed-1.png", "trace.zip", "error-context.md"]) write(`test-results/${PAGES}/a-desktop/${file}`, file);
  write(`test-results/again/a-desktop/test-failed-1.png`, "of a try, which the next one overwrites");
  const its = run(from, home, 1);
  for (const next of [2, 3]) {
    rmSync(from, { recursive: true });
    mkdirSync(from);
    assert.equal(run(from, home, next).taken, 0);
  }
  const folder = `2026-12-29-${COMMIT.slice(0, 7)}-1`;
  assert.deepEqual([its.name, its.taken, its.without], [folder, 3, 0]);
  assert.deepEqual(all("kept"), ["error-context.md", "test-failed-1.png", "trace.zip"].map(one => `${folder}/${PAGES}/a-desktop/${one}`).concat(`${folder}/kept-by-orchard`), "a check without a failure leaves no folder");
  assert.equal(readFileSync(join(home, folder, PAGES, "a-desktop/trace.zip"), "utf8"), "trace.zip");
}));

test("what is older than a week goes, then the oldest beyond the limit, and nothing that somebody else put there", () => inside(({ root, from, home, write, all }) => {
  write(`test-results/${PAGES}/a/test-failed-1.png`, "x".repeat(100));
  const kept = () => readdirSync(home).sort(), dayOf = days => `${new Date(NOW + days * DAY).toISOString().slice(0, 10)}-${COMMIT.slice(0, 7)}`;
  // Some have a name like these, or the mark, but not both. One is a link to a folder with both.
  const others = ["last-check.log", "2026-01-01-ccccccc-9/mine.txt", "of-somebody/kept-by-orchard", "notes/mine.txt"];
  for (const one of others) write(`kept/${one}`, "1");
  write("elsewhere/kept-by-orchard", "1");
  write("elsewhere/mine.txt", "x".repeat(1000));
  symlinkSync(join(root, "elsewhere"), join(home, "2026-01-02-ccccccc-9"));
  const theirs = kept();
  run(from, home, 1);
  run(from, home, 2, { now: NOW + 3 * DAY });
  run(from, home, 3, { now: NOW + DAYS * DAY - 1 });
  assert.deepEqual(kept(), [...theirs, `${dayOf(0)}-1`, `${dayOf(3)}-2`, `${dayOf(7)}-3`].sort(), "less than a week old");
  run(from, home, 4, { now: NOW + DAYS * DAY });
  assert.deepEqual(kept(), [...theirs, `${dayOf(3)}-2`, `${dayOf(7)}-3`, `${dayOf(7)}-4`].sort());
  // Each has 100 bytes and the 13 of its mark.
  run(from, home, 5, { now: NOW + DAYS * DAY + 1, all: 3 * 113 });
  assert.deepEqual(kept(), [...theirs, `${dayOf(7)}-3`, `${dayOf(7)}-4`, `${dayOf(7)}-5`].sort());
  run(from, home, 6, { now: NOW + DAYS * DAY + 2, all: 3 * 113 - 1 });
  assert.deepEqual(kept(), [...theirs, `${dayOf(7)}-5`, `${dayOf(7)}-6`].sort());
  assert.deepEqual([...others.map(one => `kept/${one}`), "elsewhere/mine.txt"].filter(one => !existsSync(join(root, one))), []);
  assert.deepEqual(all("elsewhere"), ["kept-by-orchard", "mine.txt"]);
}));

test("only what is certain to be played data goes where everybody can read it", () => inside(({ root, from, to, write, all }) => {
  const steps = ["Browser-test-browser", "Browser-test-browser--the-guards", "Browser-test-browser--10-times", "Browser-test-panel"];
  // The Host's tests have a real key. A step that nobody has named yet, and one whose name only begins alike, wait until somebody looks.
  const refused = ["Browser-test-host", "Browser-test-host--on-a-phone", "Browser-test-browsers", "Of-somebody", "x-Browser-test-browser"];
  for (const step of [...steps, ...refused]) write(`test-results/${step}/a/trace.zip`);
  mkdirSync(join(from, "Browser-test-host-that-passed"));
  write("secret", "a key");
  for (const file of [".last-run.json", "key.txt", "attachments/log.txt", "trace.zip.txt", "my-test-failed-1.png"]) write(`test-results/${PAGES}/a/${file}`);
  symlinkSync(join(root, "secret"), join(from, PAGES, "a/test-failed-1.png"));
  symlinkSync(join(from, "Browser-test-host"), join(from, "Browser-test-browser-linked"));
  const its = take(from, to, { isPublic: true });
  assert.deepEqual(all("to"), steps.map(step => `${step}/a/trace.zip`).sort());
  assert.deepEqual(its.refused, [...refused].sort());
  assert.match(say(its, "there"), /Not kept, because everybody could read it: .*Browser-test-host,/);
  // Where only the owner reads, those of a real Host stay too.
  assert(take(from, join(root, "own")).taken > steps.length && existsSync(join(root, "own/Browser-test-host/a/trace.zip")));
}));

test("a large trace takes the room of no picture, and what found none is said", () => inside(({ from, to, write, all }) => {
  write(`test-results/${PAGES}/a/trace.zip`, "x".repeat(90));
  for (const one of ["b", "c"]) write(`test-results/${PAGES}/${one}/test-failed-1.png`, "x".repeat(40));
  const its = take(from, to, { most: 100 });
  assert.deepEqual([all("to"), its.taken, its.without], [["b", "c"].map(one => `${PAGES}/${one}/test-failed-1.png`), 2, 1]);
  assert.match(say(its, "the folder x"), /the folder x\. .*1 more file found no room there\.$/);
}));

test("without a failure nothing is said, also if no page test ran at all", () => inside(({ root, to, home, all }) => {
  assert.equal(say(take(join(root, "nowhere"), to, { isPublic: true }), "there"), "");
  assert.equal(say(run(join(root, "nowhere"), home, 1), "there"), "");
  assert.deepEqual([all("to"), all("kept")], [[], []]);
}));

test("no name leads out of the folder", () => inside(({ from, home, write, all }) => {
  write(`test-results/${PAGES}/a/trace.zip`);
  for (const wrong of ["../../x", "", undefined, "1-2-3"]) assert.throws(() => keep(from, home, { commit: COMMIT, run: wrong, now: NOW }), /no name/);
  assert.deepEqual(all("kept"), []);
}));

test("every page test records what is kept, and only the closed frame has no trace", () => {
  const config = name => readFileSync(new URL(`../web/${name}`, import.meta.url), "utf8"), PICTURE = 'screenshot: "only-on-failure"';
  const base = config("playwright.config.ts");
  assert(base.includes(`${PICTURE}, trace: { mode: "retain-on-failure"`) && /^ {2}use: \{.*\.\.\.recording/m.test(base));
  assert.match(config("playwright.host.config.ts"), /use: \{ \.\.\.base\.use, reuseContext: false \}/);
  assert(config("playwright.panel.config.ts").includes(`${PICTURE}, trace: "off"`));
});
