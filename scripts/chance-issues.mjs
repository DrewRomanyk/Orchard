// The issue that each test gets when it failed by chance, one for good. merge.mjs opens them, because a job of GitHub may
// only read them. `gh` calls GitHub's program and gives back what it said.
//
// The end of an issue says which test it is about, at which commits that failed and until when it has to be repaired. The
// rest is for people, who may change it.
import { keyOf } from "./chance.mjs";
import { AT_OWNERS, HIDDEN, hidden } from "./what-ran.mjs";

/** The check in which a job of GitHub leaves what failed by chance. */
export const CHANCE = "Failed by chance";
const LABEL = "chance", HOURS = 48;
const ISSUES = "repos/{owner}/{repo}/issues";
/** Nobody but GitHub ends a block of the text, and it calls nobody by a name in it. */
const block = text => `~~~~~~~~\n${text.replaceAll("~~~~~~~~", "~~~~~~~").trim()}\n~~~~~~~~`;

/** All of them, also closed ones. It fails if one that is open does not say which test it is about. */
export function readIssues(gh) {
  // One in each line. The gh of Ubuntu 24.04 knows no --slurp, and writes the pages as several lists behind each other.
  const all = gh("api", `${ISSUES}?labels=${LABEL}&state=all&per_page=100`, "--paginate", "--jq", ".[]").split("\n").filter(Boolean).map(line => JSON.parse(line));
  return all.filter(one => !one.pull_request).map(({ number, html_url, state, ...one }) => {
    // As GitHub keeps it once somebody changed it in a browser.
    const body = (one.body ?? "").replaceAll("\r\n", "\n");
    let about;
    try {
      about = JSON.parse(HIDDEN("chance").exec(body)[1]);
    } catch {
      if (state === "open") throw new Error(`Issue #${number} has the label "${LABEL}" and does not say at its end which test it is about.`);
    }
    return { number, url: html_url, isOpen: state === "open", body, about };
  }).filter(one => one.about);
}

/** What chance.mjs has to know of them. */
export const openOnes = issues => issues.filter(one => one.isOpen).map(({ number, about }) => ({ key: about.key, number }));

/** Those that nobody repaired in time, each in a line. */
export const overdue = (issues, now = new Date()) => issues.filter(one => one.isOpen && new Date(one.about.until) < now)
  .map(({ number, about }) => `#${number} ${about.key}, since ${about.until.slice(0, 10)}, failed at ${about.commits.length} ${about.commits.length === 1 ? "commit" : "commits"}`);

/** The issue that keeps this failure from passing: it is open, and since it was opened the test also failed at another commit. */
export const openBefore = (issues, failure) => issues.find(({ isOpen, about }) => isOpen && about.key === keyOf(failure)
  && about.commits.slice(about.repaired ?? 0).some(commit => commit !== failure.commit));

const says = (failure) => [
  `At ${failure.commit}${failure.project ? `, ${failure.project}` : ""}, in "${failure.step}". It passed ${failure.tries.passed} of ${failure.tries.of} when it ran again beside itself. The load was ${failure.load.then}, and up to ${failure.load.again} in those tries.${failure.why ? ` The check stayed red, because ${failure.why}.` : ""}`,
  block(failure.said),
].join("\n\n");
const often = ({ commits }) => `**Failed by chance at ${commits.length} ${commits.length === 1 ? "commit" : "commits"}.**`;
const until = about => `**Until ${about.until.slice(0, 16).replace("T", " ")} UTC** somebody finds out why.`;

/**
 * Puts down each failure whose tries all passed, in the one issue of its test, and says where. The same failure is only
 * put down once, however often this runs.
 */
export function putDown(gh, issues, failures, now = new Date()) {
  const kept = [];
  for (const [key, its] of Map.groupBy(failures, keyOf)) {
    const there = issues.find(one => one.about.key === key), known = there?.about.commits ?? [], isTold = one => one.by === AT_OWNERS;
    const fresh = its.filter(one => !known.includes(one.commit) || !isTold(one) && there.about.toldOnly?.includes(one.commit));
    if (there && fresh.length === 0) {
      kept.push({ key, number: there.number, url: there.url });
      continue;
    }
    // Where only the owner's computer saw it, which closes nothing, see failed-once.mjs.
    const toldOnly = [...new Set([...there?.about.toldOnly ?? [], ...fresh.map(one => one.commit).filter(at => !known.includes(at))])].filter(at => !its.some(one => one.commit === at && !isTold(one)));
    const about = {
      key, commits: [...new Set([...known, ...fresh.map(one => one.commit)])], ...(toldOnly.length > 0 && { toldOnly }),
      // How many of these are from before the last repair.
      repaired: there?.isOpen ? there.about.repaired ?? 0 : there?.about.commits.length ?? 0,
      // A later failure gives nobody more time. One that comes back after its repair begins anew.
      until: there?.isOpen ? there.about.until : new Date(now.getTime() + HOURS * 3_600_000).toISOString(),
    };
    const end = `\n\n${hidden(about, "chance")}`;
    if (there) {
      // First what happened, so that a call that fails in between is made again.
      gh("api", `${ISSUES}/${there.number}/comments`, "-f", `body=${fresh.map(says).join("\n\n")}`);
      const body = there.body.replace(HIDDEN("chance"), "").replace(/^\*\*Failed by chance at .*$/m, () => often(about)).replace(/^\*\*Until .*$/m, () => until(about));
      gh("api", `${ISSUES}/${there.number}`, "-X", "PATCH", "-f", `body=${body}${end}`, "-f", "state=open");
      kept.push({ key, number: there.number, url: there.url });
      continue;
    }
    const body = [
      "A check failed only because of this test, or also because of it. Then the test passed each time that it ran again beside itself. That proves nothing about Orchard: the cause can be the test or the product.",
      often(about),
      until(about),
      "- The test gets repaired or designed anew. Raising a time limit is no repair without a reason for the time.\n- It is removed only if another test covers the same rule, and the pull request names that one.\n- Until this is closed, each report of a whole check names it.",
      ...its.map(says),
    ].join("\n\n") + end;
    // A title has room for 256 letters.
    const title = `Fails by chance: ${key}`;
    const { number, html_url } = JSON.parse(gh("api", ISSUES, "-f", `title=${title.length > 250 ? `${title.slice(0, 249)}…` : title}`, "-f", `body=${body}`, "-f", `labels[]=${LABEL}`));
    kept.push({ key, number, url: html_url });
  }
  return kept;
}
