// Keeps what Playwright leaves of a page test that failed: a picture, a trace and its words about the page. The next check empties
// that folder, and a failure that comes once can only be explained with it. docs/first-tasks/README.md says where it is.
//
// On a computer of the owner it stays for a week beside the log of the last check, and at GitHub it becomes a file of the run. Everybody
// can read that one, so nothing of a test against a real Host goes there: its trace has a key and the paths of the computer.
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const DAY = 86_400_000, MB = 1 << 20;
export const DAYS = 7;
/** Of one check, and of all that are kept on a computer. */
export const MOST = { one: 300 * MB, all: 2048 * MB };

/** The folders of steps whose tests see only played data: the page with a stand-in for the Host, and the closed frame. What nobody named here is refused. */
const PLAYED = /^Browser-test-(browser(-the-guards(-on-a-phone)?)?|panel|(browser|panel)-\d+-times)$/;
export const isPlayed = step => PLAYED.test(step);
/** What Playwright writes itself. A test can attach any other file, and web/playwright.config.ts keeps those out of the trace. */
const KINDS = [/^error-context\.md$/, /^test-failed-\d+\.png$/, /^trace\.zip$/];

/** A name that is no UTF-8 comes like this, and as a path it can lead to something else that really has this sign in its name. */
const isLost = one => one.name.includes("\ufffd");
/** Every file below a folder. It follows no link. */
function filesIn(folder, below = "") {
  return readdirSync(join(folder, below), { withFileTypes: true }).flatMap((one) => {
    const name = join(below, one.name);
    if (isLost(one)) throw new Error(`Nobody can read the name of something in ${join(folder, below)}.`);
    return one.isDirectory() ? filesIn(folder, name) : one.isFile() ? [name] : [];
  });
}
const foldersIn = folder => readdirSync(folder, { withFileTypes: true }).filter(one => one.isDirectory() && !isLost(one)).map(one => one.name).sort();
/** What Playwright wrote for one step: a folder for each test, and in it the files themselves. What lies anywhere else a test put there. */
const ofPlaywright = folder => foldersIn(folder).flatMap(test => readdirSync(join(folder, test), { withFileTypes: true }).filter(one => one.isFile() && !isLost(one) && KINDS.some(kind => kind.test(one.name))).map(one => join(test, one.name)));

/**
 * Copies what failed tests left from `web/test-results` to a new folder. `isPublic` refuses what is not certain to be played data. The small files
 * go first, so that a large trace leaves out no picture. Says how many files it took, how many found no room or could not be read, and which steps it refused.
 */
export function take(from, to, { isPublic = false, most = MOST.one } = {}) {
  const all = lstatSync(from, { throwIfNoEntry: false })?.isDirectory() ? foldersIn(from) : [], refused = isPublic ? all.filter(one => !isPlayed(one)) : [];
  // What the tries after a failure leave is overwritten by the next one, so it is of no use.
  const files = all.filter(one => !refused.includes(one) && one !== "again").flatMap(step => ofPlaywright(join(from, step)).map(file => join(step, file)))
    .map((file) => {
      const { size, nlink } = lstatSync(join(from, file));
      return { file, size, isElsewhere: nlink > 1 };
    }).sort((a, b) => a.size - b.size);
  let taken = 0, size = 0;
  for (const one of files) {
    if (size + one.size > most) break;
    const copy = join(to, one.file);
    if (one.isElsewhere || lstatSync(copy, { throwIfNoEntry: false })) continue;
    try {
      mkdirSync(dirname(copy), { recursive: true });
      copyFileSync(join(from, one.file), copy);
    } catch {
      rmSync(copy, { force: true });
      continue;
    }
    size += one.size;
    taken++;
  }
  return { taken, without: files.length - taken, refused: refused.filter(step => readdirSync(join(from, step)).length > 0) };
}

const NAME = /^(\d{4}-\d\d-\d\d)-[0-9a-f]{7}-\d+(-\d+)?$/, MARK = "kept-by-orchard";
const sizeOf = folder => filesIn(folder).reduce((sum, file) => sum + lstatSync(join(folder, file)).size, 0);

/** When a folder was kept, by its mark. A mark that nobody can read is older than all others. */
function timeOf(mark) {
  try {
    return Number(readFileSync(mark, "utf8")) || 0;
  } catch {
    return 0;
  }
}
/** Whether `keep` made a folder here. Undefined of one that nobody may enter. */
function isOurs(folder) {
  try {
    return lstatSync(join(folder, MARK), { throwIfNoEntry: false })?.isFile() ?? false;
  } catch {
    return undefined;
  }
}
/** The folders that `keep` made here, the newest first, and those with such a name of which nobody can say it. Everything else beside them is somebody else's. The place itself can be a link to a larger disk. */
const ownIn = home => (statSync(home, { throwIfNoEntry: false })?.isDirectory() ? foldersIn(home) : []).filter(name => NAME.test(name)).map(name => ({ name, folder: join(home, name), isOurs: isOurs(join(home, name)) }))
  .filter(one => one.isOurs !== false).map(one => ({ ...one, at: timeOf(join(one.folder, MARK)) })).sort((a, b) => b.at - a.at);

/** Lets us into every folder below one of ours, whatever a test made of it. */
function open(folder) {
  chmodSync(folder, 0o700);
  for (const name of foldersIn(folder)) open(join(folder, name));
}
/** The mark goes last, so that what stays after a failure is still ours. */
function remove(folder, rm) {
  for (const name of readdirSync(folder)) if (name !== MARK) rm(join(folder, name), { recursive: true });
  rm(folder, { recursive: true });
}

/**
 * Takes away what is older than a week, and the oldest as long as all of it is too large. What nobody can remove keeps nothing else from it, and takes its
 * room from the others: a folder that nobody can look into counts as large as one can be. Says the names of those that stay for good.
 */
export function clear(home, { now = Date.now(), most = MOST.all, rm = rmSync } = {}) {
  const stay = [], stuck = [];
  let size = 0, total = 0;
  const goes = (its) => {
    try {
      remove(its.folder, rm);
      total -= its.size;
    } catch {
      stuck.push(its.name);
    }
  };
  // One of a clock that was ahead must not take the room of a new one.
  for (const its of ownIn(home).sort((a, b) => (a.at > now) - (b.at > now))) {
    its.size = MOST.one;
    try {
      if (its.isOurs) {
        open(its.folder);
        its.size = sizeOf(its.folder);
      }
    } catch {
      // Then it counts as the largest.
    }
    size += its.size;
    total += its.size;
    // It can be somebody else's, so it only takes the room.
    if (!its.isOurs) stuck.push(its.name);
    else if (!(now - its.at < DAYS * DAY) || size > most) goes(its);
    else stay.push(its);
  }
  while (total > most && stay.length > 0) goes(stay.pop());
  return stuck.sort();
}

/** Keeps what failed tests left in a folder of its own, by day, commit, run and its attempt. Says the name of it, or nothing if there was nothing. */
export function keep(from, home, { commit, run, now = Date.now(), one = MOST.one, all = MOST.all, rm }) {
  const name = `${new Date(now).toISOString().slice(0, 10)}-${commit.slice(0, 7)}-${run}`, folder = join(home, name);
  if (!NAME.test(name)) throw new Error(`${name} is no name for a kept folder.`);
  let its, stuck;
  mkdirSync(home, { recursive: true });
  // Also before anything is copied. Where nobody can say what stands there, this fails, and nothing more may come.
  clear(home, { now, most: all, rm });
  try {
    // Only a new one, because what already stands there is not ours to mark and to clear.
    mkdirSync(folder);
    // First the mark, so that one that was cut goes again too.
    writeFileSync(join(folder, MARK), String(now));
    its = take(from, folder, { most: one });
    if (its.taken === 0) rmSync(folder, { recursive: true });
  } finally {
    stuck = clear(home, { now, most: all, rm });
  }
  // Where others take all the room and nobody can remove them, the new one went as well.
  return { ...its, ...(!existsSync(folder) && { taken: 0, without: its.taken + its.without }), name, stuck };
}

/** On one line, because a file can have any name, and what reads the log of a check goes by its lines. */
export const onOneLine = text => text.replaceAll(/[\s\x85]+/g, " ");

/** One line for whoever reads the check. */
export const say = ({ taken, without, refused = [], stuck = [] }, where) => [
  ...(taken > 0 ? [`Pictures and traces of failed page tests, for ${DAYS} days: ${where}. "pnpm --dir web exec playwright show-trace <trace.zip>" opens one.`] : []),
  ...(without > 0 ? [`${without} more ${without === 1 ? "file" : "files"} found no room there or could not be read.`] : []),
  ...(refused.length > 0 ? [`Not kept, because everybody could read it: ${refused.join(", ")}.`] : []),
  ...(stuck.length > 0 ? [`Beside it nobody can remove ${stuck.join(", ")}, which takes the room of others.`] : []),
].join(" ");
