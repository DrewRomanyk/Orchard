import type * as T from "../src/api/types.ts";

/** What the agent of a change says about a finding that the owner sent. A test can say something else. */
export type Answers = (chosen: T.FindingChosen) => Pick<T.ChangeAnswer, "became" | "why"> | undefined;

const ANSWERS: Answers = ({ choice, words }) => (choice === "ask" ? { became: "answered", why: `You asked: ${words} It does.` } : { became: "repaired", why: "It is repaired, with a test." });

/** The reviews of changes that agents of the same task made. The review of a pull request is no such one. */
export class Reviews {
  readonly #kept = new Map<string, T.ChangeReview>();
  /** What the agent at work has to answer, by its phase. */
  readonly #asked = new Map<string, T.SendFindings>();
  answers: Answers = ANSWERS;
  groups: string[][] = [];

  /** As the store keeps it: the newest one stays, also after the work went on, until it goes back to its reviewer. */
  of(task: T.Task, isReview: (phase: T.Phase) => boolean): { changeReviews?: T.ChangeReview[] } {
    if (task.review) return {};
    const all = task.phaseDetails.flatMap((phase, i): T.ChangeReview[] => {
      const { result, run } = phase;
      if (!isReview(phase)) return [];
      const madeBy = task.phaseDetails.slice(0, i).findLast((one) => !one.readOnly)?.id;
      if (result?.decision?.kind === "sent_back") this.#kept.delete(phase.id);
      else if (result?.review) {
        const was = this.#kept.get(phase.id);
        const by = [run, ...phase.history].find((one) => one?.generation === result.review!.generation);
        this.#kept.set(phase.id, {
          phaseId: phase.id, resultId: result.id, commit: result.commit, accountId: by?.accountId ?? "", generation: result.review.generation, at: result.at,
          word: result.review.word, scope: result.review.scope ?? "unknown", outside: result.outside?.find(({ resultId }) => resultId === result.id)?.parts ?? [], summary: result.summary, gaps: result.gaps, ...(madeBy !== undefined && { madeBy }),
          findings: (result.findings ?? []).map((found, n) => ({ ...(was?.resultId === result.id ? was.findings[n] : {}), found })),
        });
      }
      const kept = this.#kept.get(phase.id);
      return kept ? [kept] : [];
    });
    for (const review of all) {
      const group = this.groups.find((ids) => ids.includes(review.phaseId));
      if (!group) continue;
      review.reviewerIds = group;
      review.complete = group.every((id) => all.some((one) => one.phaseId === id && one.commit === review.commit));
      if (review.complete) review.round = 1;
    }
    return all.length > 0 ? { changeReviews: all } : {};
  }

  #one = (id: string) => [...this.#kept.values()].find((one) => one.resultId === id);

  /** False if this is not the newest review of what that phase made. */
  sent(phase: T.Phase, request: T.SendFindings): boolean {
    const members = [request, ...request.others ?? []];
    const anchor = this.#one(request.reviewId);
    if (!anchor || anchor.complete === false || anchor.round !== request.round) return false;
    const expected = new Set(anchor.reviewerIds ?? [anchor.phaseId]);
    for (const { reviewId, chosen } of members) {
      const review = this.#one(reviewId);
      if (!review || !expected.delete(review.phaseId) || review.madeBy !== phase.id || review.commit !== anchor.commit) return false;
      if (chosen.some((one) => !review.findings[one.finding - 1] || one.choice === "ask" && !one.words)) return false;
    }
    if (expected.size) return false;
    for (const { reviewId, chosen } of members) {
      const review = this.#one(reviewId)!;
      for (const one of chosen) {
        const finding = review.findings[one.finding - 1]!;
        finding.chosen = one;
        if (one.choice !== "set_aside") delete finding.answer;
      }
    }
    this.#asked.set(phase.id, request);
    return true;
  }

  /** With what the agent hands in. */
  answered({ id }: T.Phase, commit: string): void {
    const asked = this.#asked.get(id);
    this.#asked.delete(id);
    if (!asked) return;
    for (const { reviewId, chosen } of [asked, ...asked.others ?? []]) {
      const review = this.#one(reviewId);
      for (const one of chosen) {
        if (one.choice === "set_aside") continue;
        const says = this.answers(one);
        if (says && review) review.findings[one.finding - 1]!.answer = { ...says, commit };
      }
    }
  }
}
