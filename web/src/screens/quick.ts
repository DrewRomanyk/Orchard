import type { Account, HelpOption, HelpRequest, Phase, Project, Proposal, ProposalLine, Task } from "../api/types.ts";
import { olderOf } from "./facts.ts";

// Which decisions are short enough for a row of Home. The row draws every word that they rest on, and none of it is cut. Whatever
// has more to read opens beside it.

/** A label that fits on a button. */
const SHORT = 28;
/** So many characters are about four lines of a row. */
const WORDS = 320;
/** So many titles of new tasks stand in a row. */
export const TITLES = 5;

/** The question with all that belongs to it is short, and so are its answers, at most three. What happens without an answer stands only on its page. */
export function inRow(request: HelpRequest, task: Pick<Task, "stage" | "design">): boolean {
  const { options, state, with: who, original, requestedScope, publication } = request;
  const words = [request.ask, request.situation, request.leadNote, request.ownerBecause, reasoned(request), ...options.map(({ consequence }) => consequence)];
  return state === "open" && who === "owner" && task.stage !== "dropped" && task.design.publication?.number === publication
    && original === undefined && requestedScope === undefined && words.join("").length <= WORDS
    && options.length > 0 && options.length <= 3 && options.every(({ label }) => label.length <= SHORT);
}

/**
 * The start that an answer leads to is like any other, so one line says all that the owner has to know. Whatever the page of
 * the question says a word about is read there first: a pause, a merge that is missing, and an account that costs money for
 * each use, runs through a plugin, or may not be ready.
 */
export const plainStart = ({ startsWithout }: Pick<Phase, "startsWithout">, project: Pick<Project, "paused"> | undefined, { available, asking, limit, kept, plugin, byUse, budget }: Account): boolean =>
  project !== undefined && !project.paused && startsWithout === undefined && available && !asking && !limit && !kept && plugin === undefined && byUse === undefined && budget !== "spent";

const bare = (text: string) => text.trim().replace(/\.$/, "").trimEnd().toLowerCase();

/** The answer that is suggested, if the suggestion is exactly one of them. "No strong opinion" does not suggest "No". */
export function suggested({ options, recommendation }: Pick<HelpRequest, "options" | "recommendation">): HelpOption | undefined {
  const all = options.filter(({ label }) => recommendation !== undefined && bare(label) === bare(recommendation));
  return all.length === 1 ? all[0] : undefined;
}

/** The suggestion in its own words, if it says more than one of the answers. */
export const reasoned = (request: Pick<HelpRequest, "options" | "recommendation">) => (suggested(request) ? undefined : request.recommendation);

/** Its summary is short, its checks all passed, and nobody has anything to add to it: no gap, no finding, no word of the Lead or a reviewer. */
export function plainResult({ status, result, checks }: Pick<Phase, "status" | "result" | "checks">, task: Task, project: Project | undefined): boolean {
  return status === "result" && result !== undefined && !result.decision && task.stage !== "dropped"
    && task.design.publication?.number === result.publication && result.summary.length <= WORDS
    && checks.length > 0 && checks.every(({ state, commit }) => state === "pass" && commit === result.commit)
    && result.gaps.length === 0 && !result.findings?.length && !result.review && !result.offer && result.steered?.word !== "yes"
    && project !== undefined && olderOf(task, project) === undefined;
}

/** The titles and their priorities say it all: no design is approved with it, and nothing starts. */
export const plainList = ({ tasks }: Pick<Proposal, "tasks">): boolean => tasks.length <= TITLES && tasks.every(({ approves, starts }) => !approves && starts === undefined);

/** The priority that a new task gets with the list, unless it is the normal one that it would have anyway. */
export const ownPriority = ({ priority, initiativeId }: Pick<ProposalLine, "priority" | "initiativeId">, project: Pick<Project, "priority"> | undefined) =>
  (priority === "normal" && initiativeId === undefined && project?.priority.level === "normal" ? undefined : priority);
