import type { ChangeFinding, ChangeReview, Changes, FindingChoice, FindingChosen, Phase, PhaseResult, Task } from "../api/types.ts";
import { isReviewer } from "../ui/phases.ts";
import { count, list, short } from "../ui/words.ts";
import { linesOf } from "./pullRequestView.ts";

// What the owner sees and decides about the review of a change. Both views of it draw only what is worked out here.

export function members(task: Task, review: ChangeReview): ChangeReview[] {
  if (!review.reviewerIds) return [review];
  return review.reviewerIds.flatMap((id) => task.changeReviews?.filter((one) => one.phaseId === id && one.commit === review.commit) ?? []);
}

/** Only the first result present for the commit carries the table. Its draft belongs to all of those results. */
export function reviewBy(task: Task, phaseId: string): (ChangeReview & { results?: string[] }) | undefined {
  const review = task.changeReviews?.find((one) => one.phaseId === phaseId);
  if (!review?.reviewerIds) return review;
  const all = members(task, review);
  if (all[0]?.phaseId !== phaseId) return undefined;
  const name = (one: ChangeReview) => task.phaseDetails.find((step) => step.id === one.phaseId)?.name ?? one.phaseId;
  const attributed = (field: "gaps" | "outside") => all.flatMap((one) => one[field].map((text) => name(one) + " · " + text));
  const complete = all.length === review.reviewerIds.length && all.every((one) => one.complete);
  return {
    ...review, results: all.map((one) => one.resultId), complete,
    word: all.some((one) => one.word === "findings") ? "findings" : "clear",
    scope: all.some((one) => one.scope === "outside") ? "outside" : complete && all.every((one) => one.scope === "inside") ? "inside" : "unknown",
    findings: all.flatMap((one) => one.findings), gaps: attributed("gaps"), outside: attributed("outside"),
  };
}

/** The table counts across reviews. Each reviewer and the builder know a finding by its result and local number. */
export function sendTogether({ results, round }: { results: { id: string; size: number }[]; round: number | undefined }, commit: string, chosen: FindingChosen[]) {
  let offset = 0;
  const split = results.map(({ id, size }) => {
    const selected = chosen.filter(({ finding }) => finding > offset && finding <= offset + size);
    const local = selected.map((one) => ({ ...one, finding: one.finding - offset }));
    offset += size;
    return { reviewId: id, chosen: local };
  });
  const findings = { ...split[0]!, ...(split.length > 1 && { others: split.slice(1) }), ...(round !== undefined && { round }) };
  const note = split.length === 1 ? noteOf({ commit }, chosen) : split
    .filter((one) => one.chosen.some(goes))
    .map((one) => one.reviewId + " · " + noteOf({ commit }, one.chosen)).join("\n\n");
  return { findings, note };
}

/** A finding with the number that the owner and the agents know it by. */
export interface Numbered { number: number; finding: ChangeFinding }

export type Group = "open" | "notFollowed" | "aside" | "repaired";

/** Where a finding stands, as the owner and the agent of the change said last. That one's word is no review. */
export function groupOf({ chosen, answer }: ChangeFinding): Group {
  if (answer?.became === "repaired") return "repaired";
  if (chosen?.choice === "set_aside") return "aside";
  return answer?.became === "not_followed" ? "notFollowed" : "open";
}

export function groupsOf({ findings }: Pick<ChangeReview, "findings">): Record<Group, Numbered[]> {
  const groups: Record<Group, Numbered[]> = { open: [], notFollowed: [], aside: [], repaired: [] };
  findings.forEach((finding, i) => groups[groupOf(finding)].push({ number: i + 1, finding }));
  return groups;
}

/** What needs the owner comes before what is over. */
export const inOrder = (groups: Record<Group, Numbered[]>): Numbered[] => [...groups.open, ...groups.notFollowed, ...groups.aside, ...groups.repaired];

const SAYS: Record<Group, string> = { open: "open", notFollowed: "not followed", aside: "set aside", repaired: "repaired" };

export function inShort(review: Pick<ChangeReview, "findings">): string {
  const all = Object.entries(groupsOf(review)) as [Group, Numbered[]][];
  return `${count(review.findings.length, "finding")}: ${list(all.flatMap(([group, { length }]) => (length > 0 ? `${length} ${SAYS[group]}` : [])))}.`;
}

/** What the owner chose or wrote for the findings of one review and did not send yet, by their numbers. */
export type Draft = Record<number, { choice?: FindingChoice; words?: string }>;

/**
 * It begins like an answer to a worker, because it is one, so it outlives an update of Orchard. It belongs to the result that
 * it would send back: once that went, also from another window or without an answer, the next one begins with nothing chosen.
 */
export const draftOf = ({ resultId, results }: Pick<ChangeReview, "resultId"> & { results?: string[] }, way: Way) => `answer review ${results ? JSON.stringify(results) : resultId}${way.is === "off" ? "" : ` of ${way.result.id}`}`;

/** Nothing is chosen where the owner has to read an answer first. */
export interface Choice { number: number; choice: FindingChoice | undefined; words: string }

/** Until the owner says something else: what is more than small is followed, and what the agent decided against stays so. */
function begin({ found, chosen, answer }: ChangeFinding): Omit<Choice, "number"> {
  if (answer) return { choice: answer.became === "not_followed" ? "set_aside" : undefined, words: "" };
  return chosen ? { choice: chosen.choice, words: chosen.words } : { choice: found.weight === "small" ? "set_aside" : "follow", words: "" };
}

/** One for each finding that is not repaired, in the order of the review. */
export const choicesOf = (review: Pick<ChangeReview, "findings">, draft: Draft = {}): Choice[] =>
  review.findings.flatMap((finding, i) => (groupOf(finding) === "repaired" ? [] : [{ number: i + 1, ...begin(finding), ...draft[i + 1] }]));

/** Before there was a list, each finding was a gap. Nobody can tell those from what was not checked. */
export const titleOfGaps = (word: ChangeReview["word"], findings: readonly unknown[]): string =>
  word === "findings" && findings.length === 0 ? "What the review found or could not check" : "What the review could not check";

export const goes = ({ choice }: Pick<Choice, "choice">): boolean => choice === "follow" || choice === "ask";

/** What the tap sends. Words that were typed for another choice stay behind. */
export const sentOf = (choices: Choice[]): FindingChosen[] =>
  choices.flatMap((one) => (one.choice ? [{ finding: one.number, choice: one.choice, words: goes(one) ? one.words.trim() : "" }] : []));

export function counted(choices: Choice[]): string {
  const of = (choice: FindingChoice | undefined) => choices.filter((one) => one.choice === choice).length;
  const says: [number, string][] = [[of("follow"), "follow"], [of("ask"), "ask"], [of("set_aside"), "set aside"], [of(undefined), "not chosen"]];
  return says.filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`).join(" · ");
}

const numbers = (all: FindingChosen[]) => `${all.length === 1 ? "finding" : "findings"} ${list(all.map(({ finding }) => `${finding}`))}`;

/**
 * What the agent of the change reads as the owner's order. It has only numbers and the owner's own words. What the reviewer
 * wrote goes beside it as data, because that one read what strangers wrote.
 */
export function noteOf({ commit }: Pick<ChangeReview, "commit">, sent: FindingChosen[]): string {
  const follow = sent.filter(({ choice }) => choice === "follow");
  const ask = sent.filter(({ choice }) => choice === "ask");
  const orders = [follow.length > 0 && `Repair ${numbers(follow)}`, ask.length > 0 && `${follow.length > 0 ? "answer" : "Answer"} ${numbers(ask)}`].filter((one) => one !== false);
  const words = sent.filter((one) => goes(one) && one.words).map(({ finding, words }) => `Finding ${finding}: ${words}`);
  return [`${orders.join(" and ")} of the review of commit ${short(commit)}.`, ...words].join("\n\n");
}

/** The step whose work went on after this commit was reviewed. Nobody reviewed what it has now. */
export function wentOnSince(task: Task, phaseId: string, commit: string): (Phase & { save: NonNullable<Phase["save"]> }) | undefined {
  const at = task.phaseDetails.findIndex(({ id }) => id === phaseId);
  const reviewer = task.phaseDetails[at];
  const change = task.changes?.find((one) => one.phaseIds.includes(phaseId));
  const work = task.phaseDetails.slice(0, Math.max(at, 0)).findLast((one) =>
    (!change || change.phaseIds.includes(one.id)) && !isReviewer(task, one) && one.save);
  if (!reviewer || !work?.save || work.save.commit === commit) return undefined;
  // One that also saved something itself looked at that, unless the work went on since.
  const own = reviewer.save?.commit === commit && work.save.at <= reviewer.save.at;
  return own ? undefined : { ...work, save: work.save };
}

/** How the findings reach the agent of the change, or why they cannot now. */
export type Way =
  | { is: "back" | "again"; phase: Phase; result: PhaseResult; to: string }
  | { is: "off"; why: string; to?: string };

/** A result that waits goes back, and one that the owner accepted is opened again. */
export function wayTo(task: Task, { madeBy, complete }: Pick<ChangeReview, "madeBy" | "complete">): Way {
  if (complete === false) return { is: "off", why: "Wait for every reviewer of this commit." };
  const phase = task.phaseDetails.find(({ id }) => id === madeBy);
  if (task.stage === "dropped") return { is: "off", why: "This task is dropped." };
  if (!phase) return { is: "off", why: "No agent of this task made the change." };
  const to = phase.partOf ?? phase.name;
  const { result, status } = phase;
  if (status === "working") return { is: "off", to, why: `${to} is at work.` };
  if (status === "done" && result) return { is: "again", phase, result, to };
  if (status === "result" && result && !result.decision) return { is: "back", phase, result, to };
  return { is: "off", to, why: `${to} has to hand in its work first.` };
}

/** Where a line of the reviewed commit is now. `gone` if the work changed it since, and nothing if Git did not show enough to say. */
export function lineNow(since: Pick<Changes, "files" | "more"> | undefined, file: string, line: number): number | "gone" | undefined {
  if (!since || since.more.some(({ path }) => path === file)) return undefined;
  const changed = since.files.find(({ path }) => path === file);
  if (!changed) return line;
  if (changed.patch === undefined) return undefined;
  let moved = 0;
  for (const one of linesOf(changed.patch)) {
    if ("hunk" in one) {
      const [, from, many = "1", to, now = "1"] = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(one.hunk)!;
      // Of no lines Git names the one before them.
      const start = Number(from) + (many === "0" ? 1 : 0);
      if (line < start) return line + moved;
      moved = Number(to) + (now === "0" ? 1 : 0) + Number(now) - (start + Number(many));
    } else if (one.oldNum === line) return one.kind === "del" ? "gone" : one.newNum;
  }
  return line + moved;
}

/** Where a finding stands beside the change as it is now. */
export interface Placed extends Numbered {
  /** Present if that file is part of the change. */
  file?: string;
  /** Present if that line is, too. */
  line?: number;
  /** The work changed that line since the review. */
  gone: boolean;
}

/** `since` is what changed after the review. Without it the change is the one that was reviewed. */
export function placed(all: Numbered[], change: Pick<Changes, "files"> | undefined, since: { read: Pick<Changes, "files" | "more"> | undefined } | undefined): Placed[] {
  return all.map((one) => {
    const { place } = one.finding.found;
    const file = change?.files.find(({ path }) => path === place?.file);
    if (!place) return { ...one, gone: false };
    const now = place.line === undefined ? undefined : since ? lineNow(since.read, place.file, place.line) : place.line;
    const seen = typeof now === "number" && file?.patch !== undefined && linesOf(file.patch).some((line) => !("hunk" in line) && line.newNum === now);
    return { ...one, ...(file && { file: file.path }), ...(seen && { line: now }), gone: now === "gone" };
  });
}
