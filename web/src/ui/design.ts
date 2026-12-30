import type { DesignRevision, DesignVersion, Phase, Publication, RevisionLine, Task } from "../api/types.ts";

// The texts that the owner says yes to. Every task has a brief, which says what somebody wants. Only where an agent designs is
// there a design besides, which says what will be built. Both are revisions of one text, and the Host says which are designs.

/** A text by the name that it has in the address. A brief without a design keeps the name `design`, which it always had there. */
export type TextAt = "brief" | "design";

type Texts = Pick<Task, "design" | "designing">;

export interface TextOf {
  at: TextAt;
  /** What the owner calls it. */
  word: "brief" | "design";
  /** Nobody wrote a design yet if it is absent. */
  newest: DesignRevision | undefined;
  /** Oldest first. */
  revisions: RevisionLine[];
  /** The owner's newest yes to it. */
  yes: Publication | undefined;
}

export const isDesign = ({ designing }: Pick<Task, "designing">, revision: number): boolean => designing?.versions.some((one) => one.revision === revision) === true;

export function textAt(task: Texts, at: TextAt): TextOf {
  const { design, designing } = task;
  if (!designing) return { at: "design", word: "brief", newest: design.latest, revisions: design.revisions, yes: design.publication };
  const revisions = design.revisions.filter(({ number }) => isDesign(task, number) === (at === "design"));
  return at === "brief" ? { at, word: at, newest: designing.brief, revisions, yes: designing.accepted }
    : { at, word: at, newest: designing.design, revisions, yes: design.publication };
}

/** The text that a revision is one of. */
export const textWith = (task: Texts, revision: number): TextOf => textAt(task, isDesign(task, revision) ? "design" : "brief");

/** Designs are counted for themselves, because the owner thinks of a first and a second one, and not of what else was saved between them. */
export function nameOf({ designing }: Pick<Task, "designing">, revision: number): string {
  const at = designing?.versions.findIndex((one) => one.revision === revision) ?? -1;
  return at < 0 ? `r${revision}` : `v${at + 1}`;
}

/** "brief r2" or "design v1". */
export const calledOf = (task: Texts, revision: number): string => `${textWith(task, revision).word} ${nameOf(task, revision)}`;

/** The text whose newest revision waits, while the work goes on with an older one that has the owner's yes. */
export function newerIn({ design, designing }: Texts): TextAt | undefined {
  if (design.edit) return "design";
  const accepted = designing?.accepted;
  return !design.publication && accepted && accepted.revision !== designing.brief.number ? "brief" : undefined;
}

/** The brief that a design was written for. The Host says only whether that is the one that has the owner's yes now. */
export const madeFrom = (task: Pick<Task, "designing">, revision: number): string =>
  (task.designing?.versions.find((one) => one.revision === revision)?.forBrief ? nameOf(task, task.designing.accepted!.revision) : "an earlier brief than the one that you sent");

/** What a step of the phase Design said about one version. */
export interface DesignReviewed { of: DesignVersion; phase: Phase; result: NonNullable<Phase["result"]> }

/** The reviews that still count, each with the version that it got. */
export const reviewsIn = ({ designing, phaseDetails }: Pick<Task, "designing" | "phaseDetails">): DesignReviewed[] => phaseDetails.flatMap((phase) => {
  const { designs, result } = phase;
  const of = designs && result?.review && designing?.versions.find(({ reviews }) => reviews.some((one) => one.phaseId === phase.id && one.generation === result.review!.generation));
  return of ? [{ of, phase, result: result! }] : [];
});

/**
 * Its workflow has a review of designs, and none about this version ended with a word. Whoever got it can have stopped before that.
 * Of an earlier run only its ending is known, because a phase has the result of the last one.
 */
export const isUnreviewed = ({ designing, phaseDetails }: Pick<Task, "designing" | "phaseDetails">, revision: number): boolean => {
  const version = designing?.versions.find((one) => one.revision === revision);
  const ended = (id: string, generation: number) => phaseDetails.some((phase) => phase.id === id
    && (phase.result?.review?.generation === generation || phase.history.some((run) => run.generation === generation && run.ending === "finished")));
  return version !== undefined && phaseDetails.some(({ designs, review }) => designs && review) && !version.reviews.some(({ phaseId, generation }) => ended(phaseId, generation));
};
