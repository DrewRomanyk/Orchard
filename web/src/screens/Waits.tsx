import { useId, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Phase, Point, Project, Task, Wait } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { More, Quote } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { count, list } from "../ui/words.ts";

/** All tasks, once they are here, if anything has to be known about others. */
const useOthers = (needed: boolean) => useRead(needed ? paths.read.allTasks : undefined).value;

const ToTask = ({ id, title }: { id: string; title: string }) => <a className="text-primary" href={href(["tasks", id])}><Inert text={title} /></a>;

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

/** Each wait of a task with its reason. What still holds it back comes first. */
export function WaitList({ task }: { task: Task }) {
  const { waits } = task.plan;
  const all = useOthers(waits.length > 0);
  const title = (wait: Wait) => all?.find(({ id }) => id === wait.on)?.title;
  const holds = waits.filter(({ says }) => says !== undefined);
  const there = waits.filter(({ says }) => says === undefined);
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
            return row(wait, i, <>{before}<ToTask id={wait.on} title={title(wait) ?? "another task"} />{after}. <Inert text={stepOf(wait)} /> waited for it.</>);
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

/**
 * The tasks that count as merged although Orchard does not see their commit in the base branch, so that a worker of
 * this phase may not get their code. Only the first phase starts from there, and only while it has saved nothing.
 */
export function useUnseen(task: Task, phase: Pick<Phase, "id" | "save"> | undefined): { id: string; title: string }[] {
  const waits = phase && phase.id === task.phaseDetails[0]?.id && !phase.save ? task.plan.waits.filter((w) => w.notInBase) : [];
  const all = useOthers(waits.length > 0);
  return [...new Set(waits.map((w) => w.on))].flatMap((id) => {
    const other = all?.find((one) => one.id === id);
    // The code of another project never gets here, so nobody expects it.
    return other && other.projectId !== task.projectId ? [] : [{ id, title: other?.title ?? "another task" }];
  });
}

export function Unseen({ tasks, project }: { tasks: { id: string; title: string }[]; project?: Project | undefined }) {
  return tasks.length > 0 && (
    <p className="note">
      Orchard does not see the merge of <Inert text={list(tasks.map(({ title }) => `“${title}”`))} /> in {project ? <code><Inert text={project.base} /></code> : "the base branch"}.
      {" "}A worker that starts now may not get that code.
    </p>
  );
}
