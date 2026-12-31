import type { Account, Check, Finding, HelpOption, HelpRequest, Phase, PhaseResult, Project, Proposal, ProposalLine, Task } from "../api/types.ts";
import { count, steeredSays } from "../ui/words.ts";
import { nameOf, textAt } from "../ui/design.ts";
import { askedWith } from "./answer.ts";
import { olderOf } from "./facts.ts";
import { titleOfGaps } from "./findings.ts";

// Which decisions can be made in a row of Home. An answer and a list are, if the row can draw every word that they rest on. A
// result always is: the row says in short what speaks against it, and all of that before it takes the yes.

/** A label that fits on a button. */
const SHORT = 28;
/** So many characters are about four lines of a row. */
const WORDS = 320;
/** So many titles of new tasks stand in a row. */
export const TITLES = 5;

/**
 * The question with all that belongs to it is short, and so are its answers, at most three. What happens without an answer stands only on its page. If it was
 * asked together with others, the worker goes on with the answers to all of them, and the row would show only this one.
 */
export function inRow(request: HelpRequest, task: Pick<Task, "stage" | "phaseDetails" | "requests">): boolean {
  const { options, state, with: who, original, requestedScope, publication } = request;
  const words = [request.ask, request.situation, request.leadNote, request.ownerBecause, reasoned(request), ...options.map(({ consequence }) => consequence)];
  return state === "open" && who === "owner" && askedWith(request, task).length === 1 && task.stage !== "dropped" && task.phaseDetails.some(({ id, yes }) => id === request.phaseId && yes === publication)
    && original === undefined && requestedScope === undefined && words.join("").length <= WORDS
    && options.length > 0 && options.length <= 3 && options.every(({ label }) => label.length <= SHORT);
}

/**
 * The start that an answer leads to is like any other, so one line says all that the owner has to know. Whatever the page of
 * the question says a word about is read there first: a pause, a merge that is missing, and an account that costs money for
 * each use, or may not be ready.
 */
export const plainStart = ({ startsWithout }: Pick<Phase, "startsWithout">, project: Pick<Project, "paused"> | undefined, { available, asking, limit, kept, plugin, billed, budget }: Account): boolean =>
  project !== undefined && !project.paused && startsWithout === undefined && available && !asking && !limit && !kept && plugin === undefined && (billed === "plan" || billed === "nobody") && budget !== "spent";

const bareEnd = (text: string) => text.trim().replace(/\.$/, "").trimEnd();
const bare = (text: string) => bareEnd(text).toLowerCase();

/** The answer that is suggested, if the suggestion is exactly one of them. "No strong opinion" does not suggest "No". */
export function suggested({ options, recommendation }: Pick<HelpRequest, "options" | "recommendation">): HelpOption | undefined {
  const all = options.filter(({ label }) => recommendation !== undefined && bare(label) === bare(recommendation));
  return all.length === 1 ? all[0] : undefined;
}

/** The suggestion in its own words, if it says more than one of the answers. */
export const reasoned = (request: Pick<HelpRequest, "options" | "recommendation">) => (suggested(request) ? undefined : request.recommendation);

/** The result that the owner can accept now. One for an older approval, or that the worker goes on from, can only be opened. */
export const acceptable = ({ status, result, yes }: Pick<Phase, "status" | "result" | "yes">, { stage }: Pick<Task, "stage">): PhaseResult | undefined =>
  (status === "result" && result && !result.decision && result.offer?.with !== "lead" && !result.checksFirst && stage !== "dropped" && yes === result.publication ? result : undefined);

/** How the checks ended, in a few words. The first part says of how many. */
export function checksInShort(checks: Pick<Check, "state">[]): string {
  const all = checks.length;
  const many = (...states: Check["state"][]) => checks.filter(({ state }) => states.includes(state)).length;
  const [failed, running, passed] = [many("fail"), many("running"), many("pass")];
  if (all === 0) return "No checks";
  if (all === 1) return failed ? "The check failed" : running ? "The check still runs" : passed ? "The check passed" : "The check has no result";
  if (passed === all) return `All ${all} checks passed`;
  const parts = ([[failed, "failed"], [running, "still running"], [all - failed - running - passed, "without a result"]] as const).filter(([n]) => n > 0);
  return parts.map(([n, how], i) => `${n}${i === 0 ? ` of ${all} checks` : ""} ${how}`).join(", ");
}

/** Whether the checks of the pull request leave something to read that the reason above does not say already. */
export const saysMore = ({ requestChecks, checksLeft }: Pick<PhaseResult, "requestChecks" | "checksLeft">): boolean =>
  requestChecks !== undefined && !requestChecks.passed && !checksLeft?.includes(requestChecks.says);

/** What has to be read before a yes in the row: `all` of it, and in a `few` words what the row does not say already. */
export interface Against {
  few?: string;
  title?: string;
  all: (string | Finding)[];
  /** The title stands at every one, or a stranger's second line could look like one of Orchard. */
  every?: true;
}

function foundInShort(findings: Finding[]): string {
  const blocks = findings.filter(({ weight }) => weight === "blocks").length;
  const that = `that ${blocks === 1 ? "blocks" : "block"}`;
  return `The reviewer found ${count(findings.length, "problem")}${blocks === 0 ? "" : blocks === findings.length ? ` ${that}` : `, ${blocks} ${that}`}`;
}

/** The row cuts a summary that is longer than this, so nobody says yes to it before they had the rest. */
export const isCut = ({ summary }: Pick<PhaseResult, "summary">): boolean => summary.length > WORDS;

export function against(result: PhaseResult, checks: unknown[], task: Pick<Task, "id" | "design" | "designing">, project: Project | undefined): Against[] {
  const { gaps, findings = [], outside = [], review, offer, steered, checksLeft, requestChecks } = result;
  const beyond = [...new Set(outside.flatMap(({ parts }) => parts))];
  const silent = "A review of this commit did not say whether the change stayed inside what you approved.";
  const saidAlready = offer?.because?.includes(silent) && !offer.note && !offer.repair;
  const { word, newest } = textAt(task, "design");
  const found: (Against | false | undefined)[] = [
    isCut(result) && { title: "What the worker says it made", all: [result.summary] },
    checks.length === 0 && { all: ["This task has no checks, so nothing but the worker’s word supports this result."] },
    findings.length > 0 ? { few: foundInShort(findings), title: "What the reviewer found", all: findings }
      : review?.word === "findings" && { few: "The review says: findings", all: ["Something has to be repaired or could not be checked."] },
    beyond.length > 0 && { few: `A review says that ${count(beyond.length, "part")} ${beyond.length === 1 ? "is" : "are"} outside what you approved`, title: "Outside what you approved, as a review says", all: beyond, every: true },
    review?.scope === "unknown" && !saidAlready && { few: "The review does not say if it stays inside what you approved", all: [silent] },
    gaps.length > 0 && { few: `The ${review ? "reviewer" : "agent"} names ${count(gaps.length, "gap")}`, title: review ? titleOfGaps(review.word, findings) : "What the worker did not show", all: gaps },
    offer?.because !== undefined && { few: offer.note || offer.repair ? "The Lead leaves it to you" : bareEnd(offer.because), title: "Why you have this, and not the Lead", all: [offer.because, offer.note, offer.repair].filter((one) => one !== undefined && one !== "") as string[] },
    checksLeft !== undefined && { few: bareEnd(checksLeft), title: "Why Orchard did not accept this by itself", all: [checksLeft] },
    saysMore(result) && { few: requestChecks!.says, title: "The checks of the pull request", all: [requestChecks!.says] },
    steered?.word === "yes" && { few: "Somebody also wrote to this agent", all: [steeredSays(steered)] },
    task.design.edit && newest && { few: `A newer ${word} waits for you`, all: [`${nameOf(task, newest.number)} of the ${word} waits for you. This was made with ${nameOf(task, result.revision)}.`] },
    olderOf(task, project) && { few: "The project has other checks now", all: ["The project has other checks now. This task keeps those from its first approval."] },
  ];
  return found.filter((one) => one !== false && one !== undefined);
}

/** The titles and their priorities say it all: no design is approved with it, and nothing starts. */
export const plainList = ({ tasks }: Pick<Proposal, "tasks">): boolean => tasks.length <= TITLES && tasks.every(({ approves, starts }) => !approves && starts === undefined);

/** The priority that a new task gets with the list, unless it is the normal one that it would have anyway. */
export const ownPriority = ({ priority, initiativeId }: Pick<ProposalLine, "priority" | "initiativeId">, project: Pick<Project, "priority"> | undefined) =>
  (priority === "normal" && initiativeId === undefined && project?.priority.level === "normal" ? undefined : priority);
