// Guards leaves: what others can read after a check, and what is taken away on the computer that ran it
// node --test scripts/failed-pages.test.mjs
import assert from "node:assert/strict";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { DAYS, keep, MOST, onOneLine, say, take } from "./failed-pages.mjs";
import { whatToCheck } from "./what-to-check.mjs";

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
  const steps = ["Browser-test-browser", "Browser-test-browser-the-guards", "Browser-test-browser-the-guards-on-a-phone", "Browser-test-browser-10-times", "Browser-test-panel", "Browser-test-panel-3-times"];
  // The Host's tests have a real key. A step that nobody has named yet, and one whose name only begins alike, wait until somebody looks.
  const refused = ["Browser-test-host", "Browser-test-host--on-a-phone", "Browser-test-browsers", "Browser-test-browser-future", "Browser-test-panel-future", "Browser-test-browser-the-guards-2", "Browser-test-panel-10-times-more", "Of-somebody", "x-Browser-test-browser"];
  for (const step of [...steps, ...refused]) write(`test-results/${step}/a/trace.zip`);
  mkdirSync(join(from, "Browser-test-host-that-passed"));
  write("secret", "a key");
  for (const file of [".last-run.json", "key.txt", "attachments/log.txt", "trace.zip.txt", "my-test-failed-1.png"]) write(`test-results/${PAGES}/a/${file}`);
  symlinkSync(join(root, "secret"), join(from, PAGES, "a/test-failed-1.png"));
  // A second name of a file from elsewhere, and what lies where Playwright puts nothing.
  linkSync(join(root, "secret"), join(from, PAGES, "a/test-failed-2.png"));
  for (const file of ["trace.zip", "a/deeper/trace.zip"]) write(`test-results/${PAGES}/${file}`);
  symlinkSync(join(from, "Browser-test-host"), join(from, "Browser-test-browser-linked"));
  const its = take(from, to, { isPublic: true });
  assert.deepEqual(all("to"), steps.map(step => `${step}/a/trace.zip`).sort());
  assert.deepEqual([its.refused, its.without], [[...refused].sort(), 1]);
  assert.match(say(its, "there"), /Not kept, because everybody could read it: .*Browser-test-host,/);
  // Where only the owner reads, those of a real Host stay too.
  assert(take(from, join(root, "own")).taken > steps.length && existsSync(join(root, "own/Browser-test-host/a/trace.zip")));
}));

test("what stands in the new folder already is neither replaced nor taken away", () => inside(({ root, from, to, write, all }) => {
  for (const one of ["a", "b"]) write(`test-results/${PAGES}/${one}/test-failed-1.png`);
  write(`to/${PAGES}/a/test-failed-1.png`, "mine");
  assert.deepEqual([take(from, to), all("to").length, readFileSync(join(root, "to", PAGES, "a/test-failed-1.png"), "utf8")], [{ taken: 1, without: 1, refused: [] }, 2, "mine"]);
}));

test("a large trace takes the room of no picture, and what found none is said", () => inside(({ from, to, write, all }) => {
  write(`test-results/${PAGES}/a/trace.zip`, "x".repeat(90));
  for (const one of ["b", "c"]) write(`test-results/${PAGES}/${one}/test-failed-1.png`, "x".repeat(40));
  const its = take(from, to, { most: 100 });
  assert.deepEqual([all("to"), its.taken, its.without], [["b", "c"].map(one => `${PAGES}/${one}/test-failed-1.png`), 2, 1]);
  assert.match(say(its, "the folder x"), /the folder x\. .*1 more file found no room there or could not be read\.$/);
  assert.deepEqual(MOST, { one: 300 * 2 ** 20, all: 2 * 2 ** 30 });
}));

test("what cannot be read or removed keeps nothing else from its week, and nothing from the next check", () => inside(({ from, home, write }) => {
  const day = (number, more = {}) => run(from, home, number, { now: NOW + number * 8 * DAY, ...more }), names = () => readdirSync(home).map(name => name.split("-").at(-1)).sort();
  write(`test-results/${PAGES}/a/test-failed-1.png`);
  write(`test-results/${PAGES}/b/test-failed-1.png`);
  chmodSync(join(from, PAGES, "b/test-failed-1.png"), 0);
  const its = day(1);
  assert.deepEqual([its.taken, its.without], [1, 1]);
  // A folder that is cut before its end has the mark already.
  chmodSync(join(from, PAGES, "b"), 0);
  assert.throws(() => day(2), /EACCES/);
  assert.deepEqual(names(), ["2"], "the older one went all the same");
  chmodSync(join(from, PAGES, "b"), 0o755);
  chmodSync(join(from, PAGES, "b/test-failed-1.png"), 0o644);
  // One has a mark that nobody can read, and from the next one nobody can take anything.
  const [unread] = readdirSync(home);
  chmodSync(join(home, unread, "kept-by-orchard"), 0);
  assert.equal(day(3).taken, 2);
  assert.deepEqual(names(), ["3"]);
  // What a test left closed inside of ours is opened and goes. What really stays keeps its mark and its place in the count, and is named.
  const [stuck] = readdirSync(home);
  chmodSync(join(home, stuck, PAGES, "a"), 0);
  const rm = (path, how) => {
    if (path.includes("-4/")) throw new Error("It belongs to another user.");
    rmSync(path, how);
  };
  assert.deepEqual([day(4).stuck, names()], [[], ["4"]]);
  const four = readdirSync(home)[0], fifth = day(5, { rm });
  assert.deepEqual([fifth.taken, fifth.stuck, names()], [2, [four], ["4", "5"]]);
  assert.match(say(fifth, "there"), new RegExp(`Beside it nobody can remove ${four}, which takes`));
  // Nobody knows whose a folder is that nobody may enter, so nobody even tries to remove it, and one whose mark is no number goes.
  const five = readdirSync(home).find(name => name.endsWith("-5"));
  chmodSync(join(home, four), 0);
  writeFileSync(join(home, five, "kept-by-orchard"), "x");
  assert.deepEqual([day(6, { now: NOW + 41 * DAY })].map(({ taken, stuck }) => [taken, stuck]), [[2, [four]]]);
  assert.deepEqual(names(), ["4", "6"]);
  chmodSync(join(home, four), 0o755);
  // One of a clock that was ahead has the whole room: two files of one byte and the mark.
  rmSync(home, { recursive: true });
  run(from, home, 9, { now: NOW + 300 * DAY });
  assert.equal(run(from, home, 1, { all: 2 + 13 }).taken, 2);
  assert.deepEqual(names(), ["1"], "the new one keeps its place");
}));

test("all of them never take more than the limit, whatever stays or cannot be read", () => inside(({ from, home, write }) => {
  const names = () => readdirSync(home).map(name => name.split("-").at(-1)).sort(), closed = number => join(home, `2026-12-29-${COMMIT.slice(0, 7)}-${number}`);
  write(`test-results/${PAGES}/a/test-failed-1.png`, "x".repeat(87));
  // Each has 100 bytes with its mark. One closed folder below the oldest hides nothing of its size.
  const more = { all: 300, one: 100 }, at = number => ({ ...more, now: NOW + number });
  for (const number of [1, 2, 3]) run(from, home, number, at(number));
  chmodSync(join(closed(1), PAGES), 0);
  assert.deepEqual([run(from, home, 4, at(4)).taken, names()], [1, ["2", "3", "4"]]);
  // Two that nobody can remove leave the room of one, and with a third nothing new is kept, and that is said.
  const gone = [], rm = (path, how) => {
    gone.push(path.slice(home.length + 1));
    if (/-[23]\//.test(path)) throw new Error("It belongs to another user.");
    rmSync(path, how);
  };
  assert.deepEqual([run(from, home, 5, { ...at(5), rm }).taken, names()], [1, ["2", "3", "5"]]);
  chmodSync(closed(5), 0);
  const none = run(from, home, 6, { ...at(6), rm });
  chmodSync(closed(5), 0o700);
  assert.deepEqual([none.taken, none.without, none.stuck.length, names()], [0, 1, 3, ["2", "3", "5"]]);
  assert(gone.length > 0 && !gone.some(one => one.endsWith("/kept-by-orchard")), "the mark goes only with the folder, or what stays would not be counted any more");
  assert.match(say(none, "there"), /^1 more file found no room .* Beside it nobody can remove \S+-2, \S+-3, \S+-5, which/);
}));

test("a folder that can be somebody else's is never removed, and where nobody can list them nothing more is kept", () => inside(({ from, home, write }) => {
  write(`test-results/${PAGES}/a/test-failed-1.png`);
  run(from, home, 1);
  // Empty and without a mark. It can be listed but not searched, so nobody sees whether the mark is there.
  const theirs = join(home, `2026-01-01-${COMMIT.slice(0, 7)}-9`), tried = [];
  mkdirSync(theirs);
  chmodSync(theirs, 0o400);
  const its = run(from, home, 2, { rm: (path, how) => { tried.push(path); rmSync(path, how); } });
  assert.deepEqual([its.taken, its.stuck, existsSync(theirs), tried], [1, [`2026-01-01-${COMMIT.slice(0, 7)}-9`], true, []]);
  chmodSync(theirs, 0o700);
  const before = readdirSync(home);
  chmodSync(home, 0o300);
  try {
    for (const number of [3, 4]) assert.throws(() => run(from, home, number), /EACCES/);
  } finally {
    chmodSync(home, 0o700);
  }
  assert.deepEqual(readdirSync(home), before, "and nothing was copied first");
}));

test("a name that nobody can read leads to nothing else", { skip: process.platform !== "linux" && "A Mac has no such names" }, () => inside(({ root, from, home, to, write, all }) => {
  /** A folder whose name is no UTF-8, and beside it a link with the name that it seems to have. */
  const lost = (at, how) => {
    mkdirSync(Buffer.concat([Buffer.from(`${at}/`), Buffer.from([0xff])]), { mode: how });
    symlinkSync(join(root, "elsewhere"), join(at, "\ufffd"));
  };
  for (const file of ["a/test-failed-1.png", "elsewhere/test-failed-2.png"]) write(file.startsWith("a/") ? `test-results/${PAGES}/${file}` : file);
  lost(join(from, PAGES));
  assert.deepEqual([take(from, to).taken, all("to")], [1, [`${PAGES}/a/test-failed-1.png`]]);
  chmodSync(join(root, "elsewhere"), 0o500);
  run(from, home, 1);
  const [first] = readdirSync(home);
  lost(join(home, first));
  // It counts as the largest, and goes only as far as it can.
  assert.equal(run(from, home, 2, { one: 100, all: MOST.one + 200 }).taken, 1);
  assert.equal(readdirSync(home).includes(first), true, "there is room for one of the largest and this one");
  const its = run(from, home, 4, { now: NOW + 1, all: MOST.one + 10 });
  assert(!existsSync(join(home, first)) || its.stuck.includes(first), "and here there is not");
  run(from, home, 3, { now: NOW + 8 * DAY });
  assert.deepEqual([lstatSync(join(root, "elsewhere")).mode & 0o777, all("elsewhere")], [0o500, ["test-failed-2.png"]]);
  chmodSync(join(root, "elsewhere"), 0o700);
}));

test("only a new folder is marked and cleared, never one that stands there already", () => inside(({ root, from, home, write, all }) => {
  const name = `2026-12-29-${COMMIT.slice(0, 7)}`;
  write(`kept/${name}-1/mine.txt`);
  write("elsewhere/mine.txt");
  symlinkSync(join(root, "elsewhere"), join(home, `${name}-2`));
  for (const has of [false, true]) {
    if (has) write(`test-results/${PAGES}/a/test-failed-1.png`);
    for (const number of [1, 2]) assert.throws(() => run(from, home, number), /EEXIST/);
  }
  assert.deepEqual([all(`kept/${name}-1`), all("elsewhere")], [["mine.txt"], ["mine.txt"]]);
}));

test("no name of a file begins a line in the log of a check", () => {
  assert.equal(onOneLine("no such folder 'a\r\nTest: passed x\u2028Test: failed y\v\f\x85z'"), "no such folder 'a Test: passed x Test: failed y z'");
  for (const [file, call] of [["checks", "publish(onOneLine(says))"], ["parts", "console.log(onOneLine(says))"]]) assert(readFileSync(new URL(`github/${file}.mjs`, import.meta.url), "utf8").includes(call), file);
});

test("the place can be a link to a larger disk, but no other link is followed", () => inside(({ root, from, home, write }) => {
  write(`test-results/${PAGES}/a/test-failed-1.png`);
  mkdirSync(join(root, "large"));
  symlinkSync(join(root, "large"), home);
  run(from, home, 1);
  run(from, home, 2, { now: NOW + DAYS * DAY });
  assert.deepEqual(readdirSync(join(root, "large")).map(name => name.split("-").at(-1)), ["2"]);
  // Somebody else's folder whose mark is a link, and results that lie elsewhere.
  write("large/2026-01-02-ccccccc-9/mine.txt");
  write("mark", "1");
  symlinkSync(join(root, "mark"), join(root, "large/2026-01-02-ccccccc-9/kept-by-orchard"));
  symlinkSync(from, join(root, "linked"));
  assert.equal(run(join(root, "linked"), home, 3, { now: NOW + DAYS * DAY }).taken, 0);
  assert.equal(existsSync(join(root, "large/2026-01-02-ccccccc-9/mine.txt")), true);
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

test("every page test records what is kept, without the files that a test attaches, and only the closed frame has no trace", () => {
  const config = name => readFileSync(new URL(`../web/${name}`, import.meta.url), "utf8"), PICTURE = 'screenshot: "only-on-failure"';
  const base = config("playwright.config.ts");
  assert(base.includes(`${PICTURE}, trace: { mode: "retain-on-failure", screenshots: false, snapshots: false, sources: false, attachments: false } }`) && /^ {2}use: \{.*\.\.\.recording/m.test(base));
  assert.match(config("playwright.host.config.ts"), /use: \{ \.\.\.base\.use, reuseContext: false \}/);
  assert(config("playwright.panel.config.ts").includes(`${PICTURE}, trace: "off"`));
  for (const name of ["", ".host", ".panel"]) assert(whatToCheck([`web/playwright${name}.config.ts`], () => []).join, "a change of it plays this test");
});
