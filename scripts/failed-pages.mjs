// Keeps what Playwright leaves of a page test that failed: a picture, a trace and its words about the page. The next check empties
// that folder, and a failure that comes once can only be explained with it. It becomes a file of the run at GitHub, and everybody can read
// that, so nothing of a test against a real Host goes there: its trace has a key and the paths of the computer.
import { copyFileSync, lstatSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

/** As long as github.yml says. */
export const DAYS = 7;
/** Of one part of a check. */
export const MOST = 300 << 20;

/** The folders of steps whose tests see only played data: the page with a stand-in for the Host, and the closed frame. What nobody named here is refused. */
const PLAYED = /^Browser-test-(browser|panel)(-|$)/;
/** What Playwright writes itself. A test can attach any other file, and web/playwright.config.ts keeps those out of the trace. */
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
 * Copies what failed tests left from `web/test-results` to a folder. It refuses what is not certain to be played data. The small files
 * go first, so that a large trace leaves out no picture. Says how many files it took, how many found no room or could not be read, and which steps it refused.
 */
export function take(from, to, { most = MOST } = {}) {
  const all = lstatSync(from, { throwIfNoEntry: false })?.isDirectory() ? steps(from) : [], refused = all.filter(one => !PLAYED.test(one));
  // What the tries after a failure leave is overwritten by the next one, so it is of no use.
  const files = all.filter(one => !refused.includes(one) && one !== "again").flatMap(step => filesIn(join(from, step)).filter(file => KINDS.some(kind => kind.test(file.split("/").at(-1)))).map(file => join(step, file)))
    .map(file => ({ file, size: lstatSync(join(from, file)).size })).sort((a, b) => a.size - b.size);
  let taken = 0, size = 0;
  for (const one of files) {
    if (size + one.size > most) break;
    const copy = join(to, one.file);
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
  return { taken, without: files.length - taken, refused: refused.filter(step => filesIn(join(from, step)).length > 0) };
}

/** One line for whoever reads the check. */
export const say = ({ taken, without, refused = [] }, where) => [
  ...(taken > 0 ? [`Pictures and traces of failed page tests, for ${DAYS} days: ${where}. "pnpm --dir web exec playwright show-trace <trace.zip>" opens one.`] : []),
  ...(without > 0 ? [`${without} more ${without === 1 ? "file" : "files"} found no room there or could not be read.`] : []),
  ...(refused.length > 0 ? [`Not kept, because everybody could read it: ${refused.join(", ")}.`] : []),
].join(" ");
