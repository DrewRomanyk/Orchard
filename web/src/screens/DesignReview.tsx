import type { Task } from "../api/types.ts";
import { Doc, Inert, Prose, Said } from "../text/Text.tsx";
import { isUnreviewed, nameOf, reviewsIn } from "../ui/design.ts";
import { When } from "../ui/parts.tsx";
import { accountName, count, list } from "../ui/words.ts";
import { leadTo } from "./Part.tsx";
import type { TaskView } from "./Task.tsx";

const HEAD = "design-review";

/** What was said about this version, or else about the ones before it. */
function reviewsFor(task: Task, revision: number) {
  const all = reviewsIn(task).filter(({ of }) => of.revision <= revision);
  const own = all.filter(({ of }) => of.revision === revision);
  return own.length > 0 ? own : all;
}

/** Above the design, because what was found decides how one reads it. */
export function ReviewLine({ task, revision }: { task: Task; revision: number }) {
  const reviews = reviewsFor(task, revision);
  const without = isUnreviewed(task, revision);
  if (reviews.length === 0 && !without) return null;
  const found = reviews.filter(({ result }) => result.review!.word === "findings").length;
  return (
    <p className="text-sm text-muted-foreground">
      {without && <b className="font-semibold text-foreground">Nobody reviewed {nameOf(task, revision)}. </b>}
      {reviews.length > 0 && <>{reviews.length === 1 ? "The review" : count(reviews.length, "review")} of {list([...new Set(reviews.map(({ of }) => nameOf(task, of.revision)))])}: {found > 0 ? "something has to be repaired or could not be checked" : "nothing to repair"}. <button type="button" className="link" onClick={() => leadTo(HEAD)}>Read it</button></>}
    </p>
  );
}

/** What somebody else said about this version, or about an earlier one. */
export function ReviewPart({ view: { task, accounts }, revision }: { view: TaskView; revision: number }) {
  const reviews = reviewsFor(task, revision);
  if (reviews.length === 0) return null;
  return (
    <section aria-labelledby={HEAD} className="grid max-w-184 grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-4">
      <h3 id={HEAD} tabIndex={-1} className="font-semibold">Review of the design</h3>
      {reviews.map(({ of, phase, result }) => (
        <div key={phase.id} className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <p className="text-sm text-muted-foreground">
            <Inert text={phase.name} /> read {nameOf(task, of.revision)}{phase.run && <>, by <Inert text={accountName(accounts, phase.run.accountId)} /></>}, <When at={result.at} />. {result.review!.word === "clear" ? "It says that this can be built as it stands." : "It says that something has to be repaired or could not be checked."} It approves nothing.
            {of.revision !== revision && <> {nameOf(task, revision)} came after it.</>}
          </p>
          {result.gaps.length > 0 && <><p className="font-semibold">What it found or could not check</p><ul className="pl-4.5">{result.gaps.map((gap, i) => <li key={i}><Prose text={gap} /></li>)}</ul></>}
          <Said plain by="What the reviewer says"><Doc text={result.summary} top={3} /></Said>
        </div>
      ))}
    </section>
  );
}
