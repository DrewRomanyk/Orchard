import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Phase, Point, Task, Wait } from "../api/types.ts";
import { GROUPS } from "../frame/state.ts";
import { Inert } from "../text/Text.tsx";
import { More, Quote } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { textAt } from "../ui/design.ts";
import { count, withoutOf } from "../ui/words.ts";
import { StartsItself } from "./ByItself.tsx";

/** All tasks, once they are here, if anything has to be known about others. */
export const useOthers = (needed: boolean) => useRead(needed ? paths.read.allTasks : undefined).value;

export const ToTask = ({ id, title }: { id: string; title: string }) => <a className="text-primary" href={href(["tasks", id])}><Inert text={title} /></a>;

/** A sentence of the Host, in which the title of the other task leads there. */
function Sentence({ says, on, title }: { says: string; on: string; title: string | undefined }) {
  const quoted = `“${title}”`;
  const at = title === undefined ? -1 : says.indexOf(quoted);
  if (at < 0) return <><Inert text={says} /> <a className="text-primary" href={href(["tasks", on])}>Open task</a></>;
  return <><Inert text={says.slice(0, at + 1)} /><ToTask id={on} title={title!} /><Inert text={says.slice(at + quoted.length - 1)} /></>;
}

/** What is so once the point is there, around the title of the task. */
const POINT: Record<Point, [before: string, after: string]> = {
  design_approved: ["", " is approved"], accepted: ["", " is accepted"], merged: ["", " is merged"],
  flag_some: ["The flag of ", " is on for some people"], flag_everyone: ["The flag of ", " is on for everyone"], done: ["", " is done"],
};

const stepOf = (wait: Wait, task: Task) => (wait.step === "designing" ? `Writing the ${textAt(task, "design").word}` : wait.step === "merging" ? "Merging" : wait.phase ?? "A phase");

/** Each wait of a task with its reason. What still holds it back comes first. A task that is merged is at no step, so nothing holds it back, whatever came of the others. */
export function WaitList({ task }: { task: Task }) {
  const { waits } = task.plan;
  const all = useOthers(waits.length > 0);
  const title = (wait: Wait) => all?.find(({ id }) => id === wait.on)?.title;
  const named = (wait: Wait) => (title(wait) === undefined ? <ToTask id={wait.on} title="another task" /> : <>“<ToTask id={wait.on} title={title(wait)!} />”</>);
  const holds = waits.filter(({ says }) => says !== undefined);
  const there = waits.filter(({ says, reads }) => says === undefined && reads === "reached");
  const without = ({ on, until }: Wait) => (until === "accepted" ? withoutOf(all?.find(({ id }) => id === on)?.phases ?? []) : "");
  const over = waits.filter(({ says, reads }) => says === undefined && reads !== "reached");
  const row = (wait: Wait, i: number, line: ReactNode) => (
    <li key={i}>
      {line}{wait.reviewEnd && <> <Inert text={wait.reviewEnd} /></>}{wait.why && <> <span className="text-muted-foreground">Why: <Quote text={wait.why} /></span></>}
      {wait.byOwner && <span className="text-muted-foreground"> This counts as yours, so the Lead cannot loosen it.</span>}
    </li>
  );
  const rows = "grid list-none grid-cols-[minmax(0,1fr)] divide-y divide-border border-y border-border *:px-1.5 *:py-2.5";
  return (
    <>
      {holds.length > 0 && <ul className={rows}>{holds.map((wait, i) => row(wait, i, <Sentence says={wait.says!} on={wait.on} title={title(wait)} />))}</ul>}
      {there.length > 0 && (
        <More title={`${count(there.length, "thing")} that it waited for ${there.length === 1 ? "is" : "are"} there`}>{() => (
          <ul className={rows}>{there.map((wait, i) => {
            const [before, after] = POINT[wait.until];
            return row(wait, i, <>{before}{named(wait)}{after}<Inert text={without(wait)} />. <Inert text={stepOf(wait, task)} /> waited for it.</>);
          })}</ul>
        )}</More>
      )}
      {over.length > 0 && (
        <More title={`${count(over.length, "thing")} that it does not wait for any more`}>{() => (
          <ul className={rows}>{over.map((wait, i) => {
            const [before, after] = POINT[wait.until];
            return row(wait, i, <><Inert text={stepOf(wait, task)} /> no longer waits until {before.toLowerCase()}{named(wait)}{after}.</>);
          })}</ul>
        )}</More>
      )}
    </>
  );
}

/** How many tasks wait for this one now. */
export function useHeldBy(task: Task): number {
  const all = useOthers(task.waitedForBy.length > 0);
  return all?.filter(({ id, waits }) => task.waitedForBy.includes(id) && waits.some(({ on, says }) => on === task.id && says !== undefined)).length ?? 0;
}

/** A phase that cannot start yet: what it waits for, and what waits for this task in turn. */
export function TaskWaits({ task, phase, accounts }: { task: Task; phase: Phase; accounts: Account[] | undefined }) {
  const { waits, says } = task.plan;
  const others = waits.length > 0 && phase.blockedBy === says;
  const itself = task.startsItself?.holds && task.startsItself.phaseIds.includes(phase.id);
  return (
    <>
      <section aria-labelledby="waits" className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <h2 id="waits" tabIndex={-1} className="text-title font-semibold">{others ? itself ? "Starts by itself after this" : "Waits for this" : GROUPS.waiting}</h2>
        {others ? <WaitList task={task} /> : <p>{phase.blockedBy ? <Inert text={phase.blockedBy} /> : task.design.publication ? "Something before it is not finished." : phase.designs ? "It starts once you sent the brief." : `It starts once you approved the ${task.designing ? "design" : "brief"}.`}</p>}
        {task.startsItself && !task.startsItself.holds && <p className="text-muted-foreground"><Inert text={task.startsItself.says} /></p>}
      </section>
      {itself && <StartsItself task={task} accounts={accounts} />}
      {task.waitedForBy.length > 0 && (
        <section aria-labelledby="waited-for" className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <h2 id="waited-for" className="text-title font-semibold">Waiting for this one</h2>
          <OthersWait task={task} />
        </section>
      )}
    </>
  );
}

/** The tasks that this one holds back or held back, and what each of them waits for. */
export function OthersWait({ task }: { task: Task }) {
  const all = useOthers(task.waitedForBy.length > 0);
  if (!all) return <p className="text-muted-foreground">These tasks have not loaded.</p>;
  const others = task.waitedForBy.flatMap((id) => all.find((one) => one.id === id) ?? []);
  return (
    <ul className="grid list-none grid-cols-[minmax(0,1fr)] divide-y divide-border border-y border-border *:px-1.5 *:py-2.5">
      {others.map(({ id, title, waits }) => {
        const holds = waits.filter(({ on }) => on === task.id);
        return (
          <li key={id}>
            <ToTask id={id} title={title} />
            {holds.length === 0 ? <p className="text-sm text-muted-foreground">Not held back by this any more</p>
              : holds.map(({ says }, i) => <p key={i} className="text-sm text-muted-foreground"><Inert text={says} /></p>)}
          </li>
        );
      })}
    </ul>
  );
}
