import type { ReactNode } from "react";
import type { ChangeState, Id, InboxItem, NamedChanges, TaskChange } from "../api/types.ts";
import { ChevronRight } from "../components/icons.tsx";
import { ROW, ROWS, Says } from "../components/row.tsx";
import { Glyph } from "../frame/Glyph.tsx";
import { groupColor, type State } from "../frame/state.ts";
import { Inert } from "../text/Text.tsx";
import { wholeOf, type OneChange } from "../ui/changes.ts";
import { href } from "../ui/route.ts";
import { stateWord } from "../ui/words.ts";
import { useStanding } from "./TaskHead.tsx";

/** For the focus, once the page shows this one. */
export const lineId = (change: Id) => `change-${change}`;
/** The page of the task with this change. Whatever only belongs to another one goes. */
export const toChange = (task: Id, change: Id) => href(["tasks", task], { change });

const LOOKS: Record<ChangeState, State> = { waits: "waiting", working: "working", yours: "waiting", accepted: "on_its_way", merged: "done", out: "dropped" };

/** Only the inbox says that one needs the owner. */
const askedIn = (about: InboxItem[] | undefined, { id }: TaskChange) => about?.find(({ section, changeId }) => section === "needs_you" && changeId === id);

/**
 * The changes of a task, a line each, in the order in which they are built. The one that the page is about is open, and any
 * other one opens in its place.
 */
export function ChangeLines({ task, children }: { task: OneChange; children: ReactNode }) {
  const whole = wholeOf(task);
  const about = useStanding(whole)?.about;
  return (
    <ul aria-label="Changes of this task" className={ROWS}>
      {whole.changes!.map((change) => {
        const { id, title, says, state } = change;
        const asked = askedIn(about, change);
        const sign = <Glyph state={asked ? asked.kind as State : LOOKS[state]} />;
        const end = <>{asked && <span className={`font-semibold ${groupColor.needs}`}>{stateWord[asked.kind]}. </span>}<Inert text={says} /></>;
        return (
          <li key={id} className="grid grid-cols-[minmax(0,1fr)]">
            {id !== task.change?.id
              ? <a className={ROW} href={toChange(task.id, id)}>{sign}<Says title={<Inert text={title} />} end={end} /><ChevronRight className="text-muted-foreground" /></a>
              : (
                <>
                  <div className="flex min-h-11 items-center gap-2.5 px-1.5 py-2 [&>svg]:shrink-0">
                    {sign}
                    <Says title={<h3 id={lineId(id)} tabIndex={-1} className="scroll-mt-16 text-base font-semibold"><Inert text={title} /></h3>} end={end} />
                  </div>
                  <div className="grid grid-cols-[minmax(0,1fr)] gap-5 pt-1 pb-4">{children}</div>
                </>
              )}
          </li>
        );
      })}
    </ul>
  );
}

/** Which other change the agent works on now, and which ones need the owner too. An answer here is about this one alone. */
export function OtherChanges({ task }: { task: OneChange }) {
  const whole = wholeOf(task);
  const about = useStanding(whole)?.about;
  const others = (whole.changes ?? []).filter(({ id }) => id !== task.change?.id).flatMap((change) => {
    const asked = askedIn(about, change);
    return asked ? [{ change, state: asked.kind as State, says: "Waits for you too" }] : change.state === "working" ? [{ change, state: "working" as const, says: "The agent works on this one now" }] : [];
  });
  if (others.length === 0) return null;
  return (
    <ul aria-label="Other changes of this task" className={ROWS}>
      {others.map(({ change, state, says }) => <li key={change.id}><a className={ROW} href={toChange(task.id, change.id)}><Glyph state={state} /><Says title={<Inert text={change.title} />} end={says} /><ChevronRight className="text-muted-foreground" /></a></li>)}
    </ul>
  );
}

/** What approving this design makes of the changes of the task, in the Host's words. */
export function NamedInDesign({ of: { changes, out }, word, starts }: { of: NamedChanges; word: string; starts: boolean }) {
  const anew = changes.filter((one) => one.anew), one = anew.length === 1;
  const known = anew.filter(({ id }) => id !== undefined).length;
  const them = known === 0 ? (one ? "the new change" : "the new changes") : known === anew.length ? (one ? "the change that comes back" : "the changes that come back") : "the changes that are new or come back";
  return (
    <>
      <p>This {word} names {changes.length === 1 ? "one change" : `${changes.length} changes`}{changes.length > 1 && ", each with a pull request of its own. One agent builds them after each other"}:</p>
      <ol className="list-decimal pl-5.5">
        {changes.map(({ name, title, says, standsOn }) => (
          <li key={name}><Inert text={title} />. <span className="text-muted-foreground">{says}{standsOn !== undefined && <>, after <Inert text={`“${standsOn}”`} /> is accepted</>}.</span></li>
        ))}
      </ol>
      {starts && anew.length > 0 && changes.length > 1 && <p className="note">What you let start by itself counts for {them} too.</p>}
      {out.length > 0 && (
        <div className="note">
          <p><b>This takes {out.length === 1 ? "a change" : `${out.length} changes`} out:</b></p>
          <ul className="pl-4.5">{out.map(({ id, title, says }) => <li key={id}><Inert text={title} />. <Inert text={says} /></li>)}</ul>
        </div>
      )}
    </>
  );
}
