// Keeps what Playwright leaves of a page test that failed: a picture, a trace and its words about the page. The next check empties
// that folder, and a failure that comes once can only be explained with it. docs/first-tasks/README.md says where it is.
//
// On a computer of the owner it stays for a week beside the log of the last check, and at GitHub it becomes a file of the run. Everybody
// can read that one, so nothing of a test against a real Host goes there: its trace has a key and the paths of the computer.
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const DAY = 86_400_000, MB = 1 << 20;
export const DAYS = 7;
/** Of one check, and of all that are kept on a computer. */
export const MOST = { one: 300 * MB, all: 2048 * MB };

/** The folders of steps whose tests see only played data: the page with a stand-in for the Host, and the closed frame. What nobody named here is refused. */
const PLAYED = /^Browser-test-(browser|panel)(-|$)/;
/** What Playwright writes itself. A test can attach any other file. */
const KINDS = [/^error-context\.md$/, /^test-failed-\d+\.png$/, /^trace\.zip$/];

/** Every file below a folder. It follows no link. */
function filesIn(folder, below = "") {
  return readdirSync(join(folder, below), { withFileTypes: true }).flatMap((one) => {
    const name = join(below, one.name);
    return one.isDirectory() ? filesIn(folder, name) : one.isFile() ? [name] : [];
  });
}
const steps = folder => readdirSync(folder, { withFileTypes: true }).filter(one => one.isDirectory()).map(one => one.name).sort();

/**
 * Copies what failed tests left from `web/test-results` to a folder. `isPublic` refuses what is not certain to be played data. The small files
 * go first, so that a large trace leaves out no picture. Says how many files it took, how many found no room, and which steps it refused.
 */
export function take(from, to, { isPublic = false, most = MOST.one } = {}) {
  const all = lstatSync(from, { throwIfNoEntry: false })?.isDirectory() ? steps(from) : [], refused = isPublic ? all.filter(one => !PLAYED.test(one)) : [];
  // What the tries after a failure leave is overwritten by the next one, so it is of no use.
  const files = all.filter(one => !refused.includes(one) && one !== "again").flatMap(step => filesIn(join(from, step)).filter(file => KINDS.some(kind => kind.test(file.split("/").at(-1)))).map(file => join(step, file)))
    .map(file => ({ file, size: lstatSync(join(from, file)).size })).sort((a, b) => a.size - b.size);
  let taken = 0, size = 0;
  for (const one of files) {
    if (size + one.size > most) break;
    mkdirSync(dirname(join(to, one.file)), { recursive: true });
    copyFileSync(join(from, one.file), join(to, one.file));
    size += one.size;
    taken++;
  }
  return { taken, without: files.length - taken, refused: refused.filter(step => filesIn(join(from, step)).length > 0) };
}

const NAME = /^(\d{4}-\d\d-\d\d)-[0-9a-f]{7}-\d+(-\d+)?$/, MARK = "kept-by-orchard";
const sizeOf = folder => filesIn(folder).reduce((sum, file) => sum + lstatSync(join(folder, file)).size, 0);

/** The folders that `keep` made here, the newest first. Everything else beside them is somebody else's. */
const ownIn = home => (lstatSync(home, { throwIfNoEntry: false })?.isDirectory() ? steps(home) : []).filter(name => NAME.test(name) && lstatSync(join(home, name, MARK), { throwIfNoEntry: false })?.isFile())
  .map(name => ({ folder: join(home, name), at: Number(readFileSync(join(home, name, MARK), "utf8")) })).sort((a, b) => b.at - a.at);

/** Takes away what is older than a week, and the oldest as long as all of it is too large. */
export function clear(home, { now = Date.now(), most = MOST.all } = {}) {
  let size = 0;
  for (const { folder, at } of ownIn(home)) {
    size += sizeOf(folder);
    if (!(now - at < DAYS * DAY) || size > most) rmSync(folder, { recursive: true });
  }
}

/** Keeps what failed tests left in a folder of its own, by day, commit, run and its attempt. Says the name of it, or nothing if there was nothing. */
export function keep(from, home, { commit, run, now = Date.now(), one = MOST.one, all = MOST.all }) {
  const name = `${new Date(now).toISOString().slice(0, 10)}-${commit.slice(0, 7)}-${run}`, folder = join(home, name);
  if (!NAME.test(name)) throw new Error(`${name} is no name for a kept folder.`);
  // First the mark, so that one that was cut goes again too.
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, MARK), String(now));
  const its = take(from, folder, { most: one });
  if (its.taken === 0) rmSync(folder, { recursive: true });
  clear(home, { now, most: all });
  return { ...its, name };
}

/** One line for whoever reads the check. */
export const say = ({ taken, without, refused = [] }, where) => [
  ...(taken > 0 ? [`Pictures and traces of failed page tests, for ${DAYS} days: ${where}. "pnpm --dir web exec playwright show-trace <trace.zip>" opens one.`] : []),
  ...(without > 0 ? [`${without} more ${without === 1 ? "file" : "files"} found no room there.`] : []),
  ...(refused.length > 0 ? [`Not kept, because everybody could read it: ${refused.join(", ")}.`] : []),
].join(" ");
