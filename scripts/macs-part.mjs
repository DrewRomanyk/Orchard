// What the output of a Mac's part says about its commit, for merge.mjs on the owner's Mac and for github/mac.mjs on GitHub's.
import { statfsSync } from "node:fs";
import { homedir } from "node:os";
import { failedByThemselves, failedSoFar, failedTests, last, ofFailed, read } from "./what-ran.mjs";

export const MACS = "the Mac's part";
/** What breaks a step without a word about the commit. Some tests play a full disk and say the same, so there has to be no room now either. */
const NO_ROOM = /No space left on device|\bENOSPC\b|database or disk is full/, NO_NETWORK = /Could not resolve host|failed to download|Timeout was reached|error sending request|\b(ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ERR_PNPM_\w*FETCH\w*)\b/;
/** Whether the disk has as much room as a step needs at least. */
export const hasRoom = folder => (disk => disk.bavail * disk.bsize)(statfsSync(folder)) >= 2 ** 30;
/** Cargo and pnpm warn of each try that fails, and go on. */
const withoutWarnings = said => said.replaceAll(/^ *(warning: |\[?WARN\b).*$/gm, "");
/**
 * Why a step that failed says nothing of the commit, if so. `cut` says what cut its run, if anything did. A test that failed by its name
 * counts whatever cut the run later, also if its step never ended. Of a step without one nobody knows then.
 */
export function whyBroke({ said }, { isFull, cut, isNamed = failedByThemselves(said).length > 0 }) {
  if (isFull && NO_ROOM.test(ofFailed(said))) return "the disk was full";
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
function sayFailed(steps, room) {
  const isOfAComputer = name => name.includes(homedir()) || /(^|[\s"'(])(~|file:)?\/\w/.test(name);
  const names = [...new Set(steps.flatMap(({ name, said }) => failedTests(said).length > 0 ? failedTests(said).map(test => isOfAComputer(test) ? name : test) : [name]))];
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
  return { state: "failure", says: `${bad.length > 0 ? sayFailed(bad, LETTERS - where.length) : `Failed: ${failed} of its tests, and no step says which`}${where}`, bad };
}

/**
 * Tests that pass without one thing that they ask on an owner's Mac: whether macOS hides its own programs, whose protection is off on GitHub's. The
 * rest of them counts. Any other test that could not try something, or one of these for another reason, leaves no result, or a pass would
 * say more than what was played. So a new one first needs somebody who decides that, and stands here then.
 */
export const UNPROTECTED = ["killed-host what_hides_from_a_dead_host_is_found_by_the_next_one", "process hidden::what_surely_belongs_to_a_run_ends_with_it_and_the_rest_is_only_named",
  "process hidden::a_host_that_started_again_finds_what_hides_too", "process hidden::what_is_left_in_the_session_of_a_dead_guard_is_only_named", "run-through-a-plugin an_agent_that_hides_from_the_guard_is_not_taken_for_ended"];
export const WITHOUT = "Not tried: whether macOS hides its own programs, because its protection is off";
export const PROTECTION = "crates/runner/tests/common/protection.rs";
/** Where one of them stands. */
export const sourceOf = one => one.startsWith("process ") ? "crates/runner/tests/process/hidden.rs" : `journeys/${one.split(" ")[0]}.rs`;
/** What of that list the tests in Rust do not have. check-repo.mjs asks for it, because that runs for every change, and merge.mjs before a commit plays there. */
export const wrongUntried = read => [...UNPROTECTED.filter((one) => {
  const name = one.split(" ")[1];
  return !new RegExp(`#\\[(tokio::)?test[^]{0,200}?\\bfn ${name.split("::").at(-1)}\\(`).test(read(sourceOf(one)));
}), ...read(PROTECTION).includes(`println!("${WITHOUT}");`) ? [] : [WITHOUT]];
