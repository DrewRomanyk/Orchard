// What the output of a Mac's part says about its commit, for merge.mjs on the owner's Mac and for github/mac.mjs on GitHub's.
import { statfsSync } from "node:fs";
import { homedir } from "node:os";
import { failedByThemselves, failedSoFar, failedTests, last, ofFailed, read, saidBy } from "./what-ran.mjs";

export const MACS = "the Mac's part";
/** What breaks a step without a word about the commit. Some tests play a full disk and say the same, so there has to be no room now either. */
const NO_ROOM = /No space left on device|\bENOSPC\b|database or disk is full/, NO_NETWORK = /Could not resolve host|failed to download|Timeout was reached|error sending request|\b(ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ERR_PNPM_\w*FETCH\w*)\b/;
/** Whether the disk has as much room as a step needs at least. */
export const hasRoom = folder => (disk => disk.bavail * disk.bsize)(statfsSync(folder)) >= 2 ** 30;
/** Cargo and pnpm warn of each try that fails, and go on. */
const withoutWarnings = said => said.replaceAll(/^ *(warning: |\[?WARN\b).*$/gm, "");
// One Rust step can report a disk error and an independent failure. Missing output proves no disk error.
function besidesDisk(said, names) {
  return names.filter(name => !NO_ROOM.test(saidBy(said, name)));
}
/**
 * Why a step that failed says nothing of the commit, if so. `cut` says what cut its run, if anything did. A test that failed by its name
 * counts whatever cut the run later, also if its step never ended. Of a step without one nobody knows then.
 */
export function whyBroke({ said }, { isFull, cut, isNamed = failedByThemselves(said).length > 0 }) {
  if (isFull && NO_ROOM.test(ofFailed(said))) {
    const names = failedByThemselves(said);
    if (names.length < 2 || besidesDisk(said, names).length === 0) return "the disk was full";
  }
  return isNamed ? undefined : cut ?? (NO_NETWORK.test(withoutWarnings(said)) ? "something did not arrive over the network" : undefined);
}
/** What failed by the time that this was written, or why nothing did and the run only broke. `why` says what cut the run, if anything did. */
function whatFailed(log, isFull, why) {
  const { steps, first } = failedSoFar(log), broke = one => whyBroke(one, { isFull, cut: why, ...(one.name === first?.step && { isNamed: true }) });
  const bad = steps.filter(one => !broke(one));
  if (first && !steps.some(one => one.name === first.step)) bad.unshift({ name: first.test, said: "" });
  return { bad, why: steps.map(broke).find(Boolean) ?? why };
}
/** The names of the tests that failed, or of a step that names none, as many as fit into so many letters. Everybody can read it, so no path of a computer stands there. */
function sayFailed(steps, room, isFull) {
  const isOfAComputer = name => name.includes(homedir()) || /(^|[\s"'(])(~|file:)?\/\w/.test(name);
  const names = [...new Set(steps.flatMap(({ name, said }) => {
    const tests = failedTests(said), real = isFull && tests.length > 1 ? besidesDisk(said, tests) : tests;
    return real.length > 0 ? real.map(test => isOfAComputer(test) ? name : test) : [name];
  }))];
  const some = (count) => `Failed: ${names.slice(0, count).join(", ")}${count < names.length ? ` and ${names.length - count} more` : ""}`;
  const fits = names.map((_, at) => some(names.length - at)).find(text => text.length <= room);
  return fits ?? `Failed: ${names[0].slice(0, room - 39)}…${names.length > 1 ? ` and ${names.length - 1} more` : ""}`;
}
/** A status of GitHub takes no more letters. */
const LETTERS = 139, short = (text, most) => text.length <= most ? text : `${text.slice(0, most - 1)}…`;
/**
 * How a Mac's part ended, by its whole output and the code that it ended with. `cut` says what cut it, if anything did, and `where` stands at
 * the end of what the status `says`. `state` is `error` for no result, which may run again. `bad` has the steps that failed.
 */
export function macsVerdict(said, { code, cut, isFull = false, where = "" }) {
  const { steps, ran, passed, failed, skipped, minutes } = read(said);
  if (!cut && code === 0 && ran === MACS && passed > 0 && failed === 0 && steps.every(one => one.is === "pass")) return { state: "success", says: `Passed ${MACS}: ${passed} tests, ${skipped} skipped, in ${minutes} min${where}`, bad: [] };
  const { bad, why } = whatFailed(said, isFull, cut);
  if (bad.length === 0 && (failed === 0 || why)) return { state: "error", says: `${short(`No result: ${why ?? `it ended with ${code}, and no step says why`}`, LETTERS - where.length)}${where}`, bad, more: why ? "" : last(said) };
  return { state: "failure", says: `${bad.length > 0 ? sayFailed(bad, LETTERS - where.length, isFull) : `Failed: ${failed} of its tests, and no step says which`}${where}`, bad };
}
