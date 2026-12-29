// Guards leaves: what others can read after a check
// node --test scripts/failed-pages.test.mjs
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { DAYS, MOST, say, take } from "./failed-pages.mjs";
import { whatToCheck } from "./what-to-check.mjs";

const PAGES = "Browser-test-browser";

/** Plays what Playwright leaves, in a folder that goes again. */
function inside(what) {
  const root = mkdtempSync(join(tmpdir(), "failed-pages-")), from = join(root, "test-results");
  const write = (name, text = "x") => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  const all = (folder, below = "") => !existsSync(join(root, folder)) ? [] : readdirSync(join(root, folder, below), { withFileTypes: true })
    .flatMap(one => one.isDirectory() ? all(folder, join(below, one.name)) : [join(below, one.name)]).sort();
  try {
    mkdirSync(from);
    return what({ root, from, to: join(root, "to"), write, all });
  } finally {
    rmSync(root, { recursive: true });
  }
}

test("a picture and a trace of a failed test are taken along, and nothing of a try, which the next one overwrites", () => inside(({ from, to, write, all }) => {
  for (const file of ["test-failed-1.png", "trace.zip", "error-context.md"]) write(`test-results/${PAGES}/a-desktop/${file}`, file);
  write(`test-results/again/a-desktop/test-failed-1.png`);
  const its = take(from, to);
  assert.deepEqual([its.taken, its.without], [3, 0]);
  assert.deepEqual(all("to"), ["error-context.md", "test-failed-1.png", "trace.zip"].map(one => `${PAGES}/a-desktop/${one}`));
  assert.equal(readFileSync(join(to, PAGES, "a-desktop/trace.zip"), "utf8"), "trace.zip");
  assert.match(say(its, "there"), new RegExp(`for ${DAYS} days: there\\.`));
  const flow = readFileSync(new URL("../.github/workflows/github.yml", import.meta.url), "utf8");
  assert.equal(Number(/name: failed-.*\n(?: {10}.*\n)*? {10}retention-days: (\d+)/.exec(flow)[1]), DAYS);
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
  const its = take(from, to);
  assert.deepEqual(all("to"), steps.map(step => `${step}/a/trace.zip`).sort());
  assert.deepEqual(its.refused, [...refused].sort());
  assert.match(say(its, "there"), /Not kept, because everybody could read it: .*Browser-test-host,/);
}));

test("a large trace takes the room of no picture, and what found none is said", () => inside(({ from, to, write, all }) => {
  write(`test-results/${PAGES}/a/trace.zip`, "x".repeat(90));
  for (const one of ["b", "c"]) write(`test-results/${PAGES}/${one}/test-failed-1.png`, "x".repeat(40));
  const its = take(from, to, { most: 100 });
  assert.deepEqual([all("to"), its.taken, its.without], [["b", "c"].map(one => `${PAGES}/${one}/test-failed-1.png`), 2, 1]);
  assert.match(say(its, "the folder x"), /the folder x\. .*1 more file found no room there or could not be read\.$/);
  assert.equal(MOST, 300 * 2 ** 20);
}));

test("what cannot be read keeps nothing else back, and no link is followed", () => inside(({ root, from, to, write, all }) => {
  for (const one of ["a", "b"]) write(`test-results/${PAGES}/${one}/test-failed-1.png`);
  chmodSync(join(from, PAGES, "b/test-failed-1.png"), 0);
  const its = take(from, to);
  assert.deepEqual([its.taken, its.without, all("to")], [1, 1, [`${PAGES}/a/test-failed-1.png`]]);
  symlinkSync(from, join(root, "linked"));
  assert.equal(take(join(root, "linked"), join(root, "other")).taken, 0);
}));

test("without a failure nothing is said, also if no page test ran at all", () => inside(({ root, to, all }) => {
  assert.equal(say(take(join(root, "nowhere"), to), "there"), "");
  assert.deepEqual(all("to"), []);
}));

test("every page test records what is kept, without the files that a test attaches, and only the closed frame has no trace", () => {
  const config = name => readFileSync(new URL(`../web/${name}`, import.meta.url), "utf8"), PICTURE = 'screenshot: "only-on-failure"';
  const base = config("playwright.config.ts");
  assert(base.includes(`${PICTURE}, trace: { mode: "retain-on-failure", screenshots: false, snapshots: false, sources: false, attachments: false } }`) && /^ {2}use: \{.*\.\.\.recording/m.test(base));
  assert.match(config("playwright.host.config.ts"), /use: \{ \.\.\.base\.use, reuseContext: false \}/);
  assert(config("playwright.panel.config.ts").includes(`${PICTURE}, trace: "off"`));
  for (const name of ["", ".host", ".panel"]) assert(whatToCheck([`web/playwright${name}.config.ts`], () => []).join, "a change of it plays this test");
});
