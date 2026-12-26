import type { HelpOption, HelpRequest, Phase, Project, Proposal, Task } from "../api/types.ts";
import { olderOf } from "./facts.ts";

// Which decisions are short enough for a row of Home. Whatever has more to read opens beside it.

/** A label that fits on a button. */
const SHORT = 28;
/** What the Lead says about a question that it passes up. The row shows all of it. */
const NOTE = 120;

/** All that the owner has to know is in the question itself, and one of at most three short answers fits. */
export function inRow(request: HelpRequest, task: Pick<Task, "stage" | "design">): boolean {
  const { options, state, with: who, original, requestedScope, leadNote, publication } = request;
  return state === "open" && who === "owner" && task.stage !== "dropped" && task.design.publication?.number === publication
    && original === undefined && requestedScope === undefined && (leadNote?.length ?? 0) <= NOTE
    && options.length > 0 && options.length <= 3 && options.every(({ label }) => label.length <= SHORT);
}

/** The answer that is suggested, if the suggestion begins with exactly one of them. */
export function suggested({ options, recommendation }: Pick<HelpRequest, "options" | "recommendation">): HelpOption | undefined {
  const words = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const said = words(recommendation ?? "");
  const all = options.filter(({ label }) => words(label).trim() && said.startsWith(words(label)));
  return all.length === 1 ? all[0] : undefined;
}

/** Its checks all passed, and nobody has anything to add to it: no gap, no finding, no word of the Lead or a reviewer. */
export function plainResult({ status, result, checks }: Pick<Phase, "status" | "result" | "checks">, task: Task, project: Project | undefined): boolean {
  return status === "result" && result !== undefined && !result.decision && task.stage !== "dropped"
    && task.design.publication?.number === result.publication
    && checks.length > 0 && checks.every(({ state, commit }) => state === "pass" && commit === result.commit)
    && result.gaps.length === 0 && !result.findings?.length && !result.review && !result.offer && result.steered?.word !== "yes"
    && project !== undefined && olderOf(task, project) === undefined;
}

/** The titles say it all: no design is approved with it, and nothing starts. */
export const plainList = ({ tasks }: Pick<Proposal, "tasks">): boolean => tasks.every(({ approves, starts }) => !approves && starts === undefined);
