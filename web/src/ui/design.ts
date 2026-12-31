import type { DesignFinding, DesignReview, DesignRevision, DesignVersion, Publication, RevisionLine, Task } from "../api/types.ts";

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

/**
 * The review that says the most about this version: its own, or else the newest one before it for the same brief, because this one
 * repairs what that found.
 */
export function reviewOf({ designing }: Pick<Task, "designing">, revision: number): { of: DesignVersion; review: DesignReview } | undefined {
  const all = designing?.versions ?? [];
  const at = all.findIndex((one) => one.revision === revision);
  const of = all.slice(0, at + 1).findLast((one) => one.review && one.accepted === all[at]!.accepted);
  return of && { of, review: of.review! };
}

/** Somebody reviewed a design for this brief, and this version came after that. */
export const isUnreviewed = (task: Pick<Task, "designing">, revision: number): boolean => {
  const found = reviewOf(task, revision);
  return found !== undefined && found.of.revision !== revision;
};

/** A finding with the number that the agents know it by. */
export interface Found { number: number; finding: DesignFinding }

/** What became of each finding, as the agent of the design says. Whatever it said nothing about is open. */
export function answersIn({ findings }: DesignReview): Record<"open" | "notFollowed" | "repaired", Found[]> {
  const all = findings.map((finding, i) => ({ number: i + 1, finding }));
  const are = (became: string | undefined) => all.filter(({ finding }) => finding.answer?.became === became);
  return { open: are(undefined), notFollowed: are("not_followed"), repaired: are("repaired") };
}

/** The brief that a design was written for. The Host says only whether that is the one that has the owner's yes now. */
export const madeFrom = (task: Pick<Task, "designing">, revision: number): string =>
  (task.designing?.versions.find((one) => one.revision === revision)?.forBrief ? nameOf(task, task.designing.accepted!.revision) : "an earlier brief than the one that you sent");
