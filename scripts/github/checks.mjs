// What a check at GitHub plays, and how it ended, for parts.mjs. Only a check that says of each of its steps that it passed has passed.
import { AREAS, saidStrict } from "../strict.mjs";
import { ORIGINS } from "../trunk.mjs";
import { GUARDED, last, NEEDS_NO_TEST, ONLY_BY_CHANCE, QUICK, read, REPEATED, whyFailed } from "../what-ran.mjs";

const FULL = 73;

/**
 * What runs for a push of `main` and for a pull request, which gets the quick check and is compared with `main`. A name of a branch is only
 * ever one argument of a program, and of the text only the known words of strict.mjs go into one.
 */
export function choose(event) {
  if (!event.pull_request) return { runs: "the whole", flags: ["--browser"] };
  const strict = saidStrict(event.pull_request.body);
  return { runs: QUICK, flags: ["--quick", ORIGINS, "--browser", ...(strict.length > 0 ? ["--strict", strict.join(",")] : [])] };
}

const cut = (text, most) => text.length <= most ? text : `${text.slice(0, most)}…`;
const NONE = "No result";

/** How a check ended, from its exit code and its output. `state` is what GitHub calls it: success, failure, or error for no result. */
export function judge({ code, log, runs }) {
  const none = why => ({ state: "error", title: `${NONE}: ${why}`, text: last(log) });
  if (code === FULL) return none("the disk is too full");
  if (code === null || code > 128) return none("it was stopped, cut or could not start");
  const { steps, ran, minutes, passed, failed, skipped, leftOut, verdict } = read(log);
  // A test that prints the same words stands above this.
  const result = log.slice(Math.max(0, log.lastIndexOf("\nWhat ran: ")));
  const wrong = steps.filter(one => one.is === "FAIL"), notRun = steps.filter(one => one.is === "not run").map(one => one.name);
  const left = [steps.length > 0 && `How long each step took:\n${steps.map(({ is, took, name }) => `${is.padEnd(7)} ${took.padStart(9)}  ${name}`).join("\n")}`, ...result.match(new RegExp("^(Repeated: |All that guards |No test is needed ).+$", "gm")) ?? [], leftOut && `Left out here:\n${leftOut}`].filter(Boolean).join("\n\n");
  // No tests at all are right only if the quick check says so itself, and names as many steps as are here. Otherwise it lost what they said.
  const needsNone = runs === QUICK && steps.length > 0 && passed + skipped === 0 && Number(NEEDS_NO_TEST.exec(result)?.[1]) === steps.length;
  if (code === 0 && ran === runs && (passed > 0 || needsNone) && failed === 0 && steps.every(one => one.is === "pass")) {
    const mac = /^ +The Mac's part, which this change needs/m.test(leftOut) ? "The Mac's part matters here" : "Without the Mac's part", tests = needsNone ? "0 tests, because this change needs none" : `${passed} tests, ${skipped} skipped, in ${minutes} min`;
    if (runs !== QUICK) return { state: "success", title: `Passed ${runs}: ${tests}. ${mac}`, text: left };
    // `hasRepeated` and `coveredBy` read these words up to the colon.
    const [, repeated, brought] = REPEATED.exec(result) ?? [];
    const guarded = GUARDED.exec(result)?.[1].split(", ").filter(one => AREAS.includes(one)) ?? [];
    return { state: "success", title: `Passed ${runs}${guarded.length > 0 ? `, all of ${guarded.join(", ")}` : ""}${repeated !== brought ? `, repeated ${repeated} of ${brought}` : ""}: ${tests}. ${mac}`, text: left };
  }
  if (wrong.length === 0) return { state: "failure", title: code === 0 ? "Failed: it does not say that everything passed" : `Failed with ${code} before any step did`, text: last(log) };
  const parts = wrong.slice(0, 5).map(({ name, said }) => {
    const { line, text } = whyFailed(said);
    return `== ${name}: ${cut(line, 500)}\n${text}`;
  });
  if (wrong.length > 5) parts.push(`Failed too: ${wrong.slice(5).map(one => one.name).join(", ")}`);
  if (notRun.length > 0) parts.push(`Not run, because something before it failed: ${notRun.join(", ")}`);
  // More than three by chance are a sign that something bigger is wrong.
  const [, byChance] = /^The verdict: FAILED: ([1-3] tests?) passed in all tries, and still counts$/m.exec(verdict) ?? [], names = wrong.map(one => one.name).join(", ");
  return { state: "failure", title: byChance ? `${ONLY_BY_CHANCE}: ${byChance} passed in all tries` : `${verdict ? "Red, and real" : "Failed"}: ${names}`, text: [verdict, ...parts, left].filter(Boolean).join("\n\n") };
}
