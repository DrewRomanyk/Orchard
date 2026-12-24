import { useId, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Phase, Point, Project, Task, Wait } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { More, Quote } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { count, list, short, withoutOf } from "../ui/words.ts";

/** All tasks, once they are here, if anything has to be known about others. */
export const useOthers = (needed: boolean) => useRead(needed ? paths.read.allTasks : undefined).value;

export const ToTask = ({ id, title }: { id: string; title: string }) => <a className="text-primary" href={href(["tasks", id])}><Inert text={title} /></a>;

/** A sentence of the Host, in which the title of the other task leads there. */
function Sentence({ says, on, title }: { says: string; on: string; title: string | undefined }) {
  const quoted = `“${title}”`;
  const at = title === undefined ? -1 : says.indexOf(quoted);
  if (at < 0) return <><Inert text={says} /> <a className="text-primary" href={href(["tasks", on])}>Open that task</a></>;
  return <><Inert text={says.slice(0, at + 1)} /><ToTask id={on} title={title!} /><Inert text={says.slice(at + quoted.length - 1)} /></>;
}

/** What is so once the point is there, around the title of the task. */
const POINT: Record<Point, [before: string, after: string]> = {
  design_approved: ["The design of ", " is approved"], accepted: ["", " is accepted"], merged: ["", " is merged"],
  flag_some: ["The flag of ", " is on for some people"], flag_everyone: ["The flag of ", " is on for everyone"], done: ["", " is done"],
};

const stepOf = (wait: Wait) => (wait.step === "designing" ? "Designing" : wait.step === "merging" ? "Merging" : wait.phase ?? "A phase");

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
      {line}{wait.why && <> <span className="text-muted-foreground">Why: <Quote text={wait.why} /></span></>}
      {wait.byOwner && <span className="text-muted-foreground"> This counts as yours, so the Lead cannot loosen it.</span>}
    </li>
  );
  const rows = "grid list-none grid-cols-[minmax(0,1fr)] gap-1.5";
  return (
    <>
      {holds.length > 0 && <ul className={rows}>{holds.map((wait, i) => row(wait, i, <Sentence says={wait.says!} on={wait.on} title={title(wait)} />))}</ul>}
      {there.length > 0 && (
        <More title={`${count(there.length, "thing")} that it waited for ${there.length === 1 ? "is" : "are"} there`}>{() => (
          <ul className={rows}>{there.map((wait, i) => {
            const [before, after] = POINT[wait.until];
            return row(wait, i, <>{before}{named(wait)}{after}<Inert text={without(wait)} />. <Inert text={stepOf(wait)} /> waited for it.</>);
          })}</ul>
        )}</More>
      )}
      {over.length > 0 && (
        <More title={`${count(over.length, "thing")} that it does not wait for any more`}>{() => (
          <ul className={rows}>{over.map((wait, i) => {
            const [before, after] = POINT[wait.until];
            return row(wait, i, <><Inert text={stepOf(wait)} /> no longer waits until {before.toLowerCase()}{named(wait)}{after}.</>);
          })}</ul>
        )}</More>
      )}
    </>
  );
}

/** What a task waits for, where nothing on the page lists it already. `first` if nothing of the overview is above it. */
export function WaitsFor({ task, first = false }: { task: Task; first?: boolean }) {
  const id = useId();
  if (!task.plan.waits.length || !["open", "on_its_way"].includes(task.stage)) return null;
  return (
    <section className={`grid grid-cols-[minmax(0,1fr)] gap-1 font-sans text-base ${first ? "" : "border-t border-border pt-4"}`} aria-labelledby={id}>
      <h3 id={id} className="font-semibold">What it waits for</h3>
      <WaitList task={task} />
    </section>
  );
}

/** The tasks that this one holds back or held back, and what each of them waits for. */
export function OthersWait({ task }: { task: Task }) {
  const all = useOthers(task.waitedForBy.length > 0);
  if (!all) return <p className="text-muted-foreground">These tasks have not loaded.</p>;
  const others = task.waitedForBy.flatMap((id) => all.find((one) => one.id === id) ?? []);
  return (
    <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-2">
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

const MERGED: Point[] = ["merged", "flag_some", "flag_everyone", "done"];

/**
 * The merged tasks whose code a worker of this phase may not get. Only the first phase starts from the base branch, and
 * only its first worker: Orchard may not see their commit there. Until something is saved, each later worker starts from
 * the commit of the first one, whatever was merged since.
 */
export function useUnseen(task: Task, phase: Pick<Phase, "id" | "save" | "run" | "baseMoved"> | undefined): { id: string; title: string }[] {
  const waits = phase && phase.id === task.phaseDetails[0]?.id && !phase.save
    ? task.plan.waits.filter((w) => w.notInBase || phase.run && phase.baseMoved && w.reads === "reached" && MERGED.includes(w.until)) : [];
  const all = useOthers(waits.length > 0);
  return [...new Set(waits.map((w) => w.on))].flatMap((id) => {
    const other = all?.find((one) => one.id === id);
    // The code of another project never gets here, so nobody expects it.
    return other && other.projectId !== task.projectId ? [] : [{ id, title: other?.title ?? "another task" }];
  });
}

/** `goesOn` is the commit at which the last worker started, if it saved nothing and another one goes on. */
export function Unseen({ tasks, project, goesOn }: { tasks: { id: string; title: string }[]; project?: Project | undefined; goesOn?: string | undefined }) {
  if (tasks.length === 0) return null;
  const names = <Inert text={list(tasks.map(({ title }) => `“${title}”`))} />;
  const base = project ? <code><Inert text={project.base} /></code> : "the base branch";
  return goesOn === undefined
    ? <p className="note">Orchard does not see the merge of {names} in {base}. A worker that starts now may not get that code. If it needs that code, bring the merge into {base} first.</p>
    : <p className="note">The next worker goes on from the older commit <code>{short(goesOn)}</code>, where the last one started. What was merged into {base} since is not in it, so it may not get the code of {names}.</p>;
}
