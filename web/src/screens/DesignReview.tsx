import type { DesignFinding, DesignReview, Task } from "../api/types.ts";
import { Tick } from "../components/choice.tsx";
import { Doc, Inert, Prose, Said } from "../text/Text.tsx";
import { answersIn, nameOf, reviewOf, type Found } from "../ui/design.ts";
import { More, When } from "../ui/parts.tsx";
import { useDraft } from "../ui/use.ts";
import { accountName, count, list } from "../ui/words.ts";
import { leadTo } from "./Part.tsx";
import { FindingCard } from "./ReviewText.tsx";
import type { TaskView } from "./Task.tsx";

const HEAD = "design-review";

/** Which findings go back to the agent of the design, by the review that has them. */
interface Ticked { review: string; findings: number[] }

export interface Ticks {
  has: (number: number) => boolean;
  tick: (number: number, yes: boolean) => void;
  numbers: number[];
  /** What the agent reads before the owner's own words. */
  says: string | undefined;
  review: string | undefined;
  /** Of the draft that a tap sends. */
  draft: string;
}

/** What is open and more than small is ticked until the owner says otherwise. What is repaired cannot be. */
export function useTicks(task: Task, revision: number): Ticks {
  const draft = `findings ${task.id}`;
  const [kept, set] = useDraft<Ticked>(draft);
  const found = reviewOf(task, revision);
  const { open = [], notFollowed = [] } = found && answersIn(found.review) || {};
  const own = kept !== undefined && kept.review === found?.review.resultId ? kept.findings : undefined;
  const numbers = [...open, ...notFollowed].filter(({ number, finding }) => (own ? own.includes(number) : !finding.answer && finding.found.weight !== "small")).map(({ number }) => number).sort((a, b) => a - b);
  return {
    numbers, has: (number) => numbers.includes(number), review: found?.review.resultId,
    tick: (number, yes) => found && set({ review: found.review.resultId, findings: yes ? [...numbers, number] : numbers.filter((one) => one !== number) }),
    says: found && numbers.length > 0 ? `Repair ${numbers.length === 1 ? "finding" : "findings"} ${list(numbers.map(String))} of the review of ${nameOf(task, found.of.revision)}.` : undefined,
    draft,
  };
}

const inShort = (review: DesignReview): string => {
  const { open, notFollowed, repaired } = answersIn(review);
  const parts = [open.length > 0 && `${open.length} open`, notFollowed.length > 0 && `${notFollowed.length} not followed`, repaired.length > 0 && `${repaired.length} repaired, as its agent says`].filter((one) => one !== false);
  return parts.length > 0 ? `${count(review.findings.length, "finding")}, ${list(parts)}` : review.gaps.length > 0 ? "it could not check everything" : "it found nothing to repair";
};

/** Above the design, because what was found decides how one reads it. */
export function ReviewLine({ task, revision }: { task: Task; revision: number }) {
  const found = reviewOf(task, revision);
  if (!found) return null;
  const [name, of] = [nameOf(task, revision), nameOf(task, found.of.revision)];
  return (
    <p className="text-sm text-muted-foreground">
      {of !== name && <b className="font-semibold text-foreground">Changed since the review. </b>}
      The review of {of}: {inShort(found.review)}. <button type="button" className="link" onClick={() => leadTo(HEAD)}>Read it</button>
    </p>
  );
}

/**
 * What somebody else found in this version, or in the one that it repairs. What is open or was not followed comes first, because
 * the owner decides about that. With `ticks` they choose what goes back.
 */
export function ReviewPart({ view, revision, ticks }: { view: TaskView; revision: number; ticks: Ticks | undefined }) {
  const { task, accounts } = view;
  const found = reviewOf(task, revision);
  if (!found) return null;
  const { of, review } = found;
  const name = nameOf(task, of.revision);
  const { open, notFollowed, repaired } = answersIn(review);
  return (
    <section aria-labelledby={HEAD} className="grid max-w-184 grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-4">
      <div>
        <h3 id={HEAD} tabIndex={-1} className="font-semibold">Review of {name}</h3>
        <p className="text-sm text-muted-foreground">
          By <Inert text={accountName(accounts, review.accountId)} />, <When at={review.at} />. {review.word === "clear" && "It says that this can be built as it stands. "}{ticks && "You still decide."}
          {of.revision !== revision && <> {nameOf(task, revision)} came after it.</>}
        </p>
      </div>
      <Findings title="Open" all={open} task={task} ticks={ticks} />
      <Findings title="Not followed" all={notFollowed} task={task} ticks={ticks} />
      {review.gaps.length > 0 && <div><p className="font-semibold">What the review could not check</p><ul className="pl-4.5">{review.gaps.map((gap, i) => <li key={i}><Prose text={gap} /></li>)}</ul></div>}
      {repaired.length > 0 && <More title={`Repaired, as its agent says (${repaired.length})`}>{() => <Findings all={repaired} task={task} ticks={undefined} />}</More>}
      <More title="What the reviewer says">{() => <Said plain by="Its own words"><Doc text={review.summary} top={4} /></Said>}</More>
    </section>
  );
}

function Findings({ title, all, task, ticks }: { title?: string; all: Found[]; task: Task; ticks: Ticks | undefined }) {
  if (all.length === 0) return null;
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-2">
      {title && <h4 className="font-semibold">{title} ({all.length})</h4>}
      <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-2.5" aria-label={title ?? "Repaired"}>
        {all.map(({ number, finding }) => (
          <li key={number} className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <FindingCard finding={finding.found} id={`finding-${number}`} action={ticks ? <Tick about={`finding-${number}`} checked={ticks.has(number)} onTick={(yes) => ticks.tick(number, yes)}>Send back finding {number}</Tick> : <span className="text-muted-foreground">Finding {number}</span>} />
            <Answer finding={finding} task={task} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The word of the agent whose design it is, and nobody checked it. */
function Answer({ finding: { answer }, task }: { finding: DesignFinding; task: Task }) {
  if (!answer) return null;
  const version = nameOf(task, answer.revision);
  return <Said by={answer.became === "repaired" ? `Its agent says that ${version} repairs it` : `Why its agent did not follow it in ${version}`}><p><Prose text={answer.why} /></p></Said>;
}
