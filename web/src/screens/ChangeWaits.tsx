import { useId, useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import type { NewWait, Point, Project, SetPlan, StepKind, Task, TaskSummary } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { CommandDialog } from "../components/command.tsx";
import { findTasks } from "../frame/find.ts";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { textAt } from "../ui/design.ts";
import { Fields, useEdit } from "../ui/form.tsx";
import { Act, Field, Wait } from "../ui/parts.tsx";
import { ProjectLine, ProjectName, TaskName } from "../ui/project.tsx";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useRead } from "../ui/use.ts";
import { isFinished, list } from "../ui/words.ts";
import { WaitList } from "./Waits.tsx";

/** As in `plans.rs` of the Host. */
const MOST = 20;
const REASON = 300;

const UNTIL: Record<Point, string> = {
  design_approved: "Its brief is approved", accepted: "It is accepted", merged: "It is merged", flag_some: "Its flag is on for some people",
  flag_everyone: "Its flag is on for everyone", done: "It is done: merged, and on for everyone if it has a flag",
};

type Listed = Required<Pick<NewWait, "on" | "step" | "until" | "why">> & Pick<NewWait, "phase">;
interface Plan { waits: Listed[] }

const saved = (task: Task): Plan => ({ waits: task.plan.waits.map(({ on, step, phase, until, why }) => ({ on, step, ...(phase !== undefined && { phase }), until, why })) });
const trimmed = ({ waits }: Plan): Plan => ({ waits: waits.map((wait) => ({ ...wait, why: wait.why.trim() })) });

/** Changes what a task that is not finished waits for. */
export function ChangeWaits({ task }: { task: Task }) {
  const tasks = useRead(paths.read.allTasks);
  const projects = useRead(paths.read.projects).value;
  return <Wait of={tasks} what="the other tasks">{(all) => <Form task={task} all={all} projects={projects ?? []} />}</Wait>;
}

/** A step as the value of a choice. A phase can have any name, also that of another step. */
const stepValue = ({ step, phase }: Pick<NewWait, "step" | "phase">) => (step === "phase" ? `phase ${phase}` : step);
const stepFrom = (value: string): { step: StepKind; phase?: string } => (value.startsWith("phase ") ? { step: "phase", phase: value.slice(6) } : { step: value as StepKind });

/** Every step in the order in which the task takes them, as the value of a choice, and which one it is at. */
function stepsOf(task: Task): { steps: [value: string, name: string][]; at: number } {
  const open = task.phaseDetails.findIndex((p) => !isFinished(p));
  return {
    steps: [["designing", `Writing the ${textAt(task, "design").word}`], ...task.phaseDetails.map((p): [string, string] => [`phase ${p.name}`, p.name]), ["merging", "Merging, which you do"]],
    at: !task.design.publication ? 0 : open < 0 ? task.phaseDetails.length + 1 : open + 1,
  };
}

/** Every point but these comes after the merge. */
const BEFORE_MERGE: Point[] = ["design_approved", "accepted"];

/** The very same wait, whatever its reason is. */
const samePoint = (one: Listed, other: Listed) => one.on === other.on && one.until === other.until && stepValue(one) === stepValue(other);

/** What stands in the way of the step that the task is at, and what the owner can do there once no other task does. */
const freed = (task: Task, at: number): [step: string, then: string] | undefined => {
  const phase = task.phaseDetails[at - 1];
  return at === 0 ? [`Writing the ${textAt(task, "design").word}`, `you can approve its ${textAt(task, "design").word}`] : at > task.phaseDetails.length ? ["Merging", "you can merge it"]
    : phase?.status === "blocked" ? [phase.name, "you can start it"] : undefined;
};

function Form({ task, all, projects }: { task: Task; all: TaskSummary[]; projects: Project[] }) {
  const id = useId();
  const change = useChange();
  const { now: { waits }, wanted, nothing, outdated, edit, goOn, drop } = useEdit(`waits ${task.id}`, saved(task), trimmed, change);
  const [choosing, choose] = useState(false);
  /** The row of the task that was just chosen. Its first field takes the focus. */
  const row = useRef<string>(undefined);
  const { flag } = task.plan;
  // Another list is said above the form. The owner then decides which one counts.
  const shown = useShown({
    version: task.plan.version, flag, starts: task.startsBefore ?? { number: 0, holds: false }, dropped: all.filter((one) => one.stage === "dropped").map((one) => one.id),
  }, {
    version: () => undefined,
    flag: (was, now) => `the flag it ships behind, ${was === undefined ? "none before" : `“${was}” before`} and ${now === undefined ? "none" : `“${now}”`} now`,
    // Saving ends it. While the owner changed nothing, nothing would.
    starts: (_, now) => (now.holds && !nothing ? "what starts by itself" : undefined),
    dropped: (was, now) => (waits.some(({ on }) => now.includes(on) && !was.includes(on)) ? "that a task in this list was dropped" : undefined),
  });
  const set = (next: Listed[]) => edit({ waits: next });
  const { steps, at } = stepsOf(task);
  const placeOf = (wait: Listed) => steps.findIndex(([value]) => value === stepValue(wait));
  const isOpen = (one: TaskSummary) => one.id !== task.id && (one.stage === "open" || one.stage === "on_its_way");
  const own = (one: TaskSummary) => one.projectId === task.projectId;
  const others = all.filter(isOpen);
  const near = [...others.filter(own), ...others.filter((one) => !own(one))];
  const running = task.phaseDetails.filter((p) => p.status === "working").map((p) => p.name);
  const long = wanted.waits.find(({ why }) => [...why].length > REASON);
  const mine = wanted.waits.some((one) => !saved(task).waits.some((other) => samePoint(one, other)));
  // Only what the Host said about a point is known here. Nothing is said about a wait whose point it was not asked for.
  const reached = (wait: Listed) => task.plan.waits.some((one) => one.on === wait.on && one.until === wait.until && one.reads === "reached");
  const frees = task.plan.says !== undefined && wanted.waits.every((wait) => placeOf(wait) > at || reached(wait)) ? freed(task, at) : undefined;
  return (
    <>
      <p id={id} tabIndex={-1}>{waits.length ? "A wait holds back its step and every step after it." : "It waits for no other task."}</p>
      {outdated && (
        <div role="group" aria-label="Changed since you began" className="grid w-full grid-cols-[minmax(0,1fr)] gap-2.5 border-y border-border py-3">
          <p role="status"><b>What it waits for changed since you began.</b> {task.plan.waits.length ? "Saved now is:" : "Now it waits for nothing."}</p>
          <WaitList task={task} />
          <p>If you go on, the list below replaces all of it.</p>
          <div className="btns">
            <Button variant="outline" onClick={() => { goOn(); focusOn(id); }}>Go on with my list</Button>
            <Button variant="outline" onClick={() => { drop(); focusOn(id); }}>Take the saved one</Button>
          </div>
        </div>
      )}
      <Fields change={change}>
        {waits.map((wait, i) => {
          const other = all.find((one) => one.id === wait.on);
          return (
            <One key={i} id={`${id}-${i}`} wait={wait} other={other} first={task.phaseDetails[0]?.name} project={other && !own(other) ? projects.find((one) => one.id === other.projectId) : undefined}
              // A step that is over holds back the next one all the same, so it is only shown where it was set before.
              steps={steps.filter(([value], place) => place >= at || value === stepValue(wait))}
              set={(part) => set(waits.map((one, place) => (place === i ? { ...one, ...part } : one)))}
              move={(to) => set(waits.map((one, place) => { const { phase: _, ...rest } = one; return place === i ? { ...rest, ...to } : one; }))}
              remove={() => { set(waits.filter((_, place) => place !== i)); focusOn(id); }} />
          );
        })}
        {waits.length >= MOST ? <p>A task can wait for at most {MOST} things.</p> : near.length === 0 ? <p>There is no other task that is open.</p>
          : <Button variant="outline" className="min-h-11 justify-self-start" onClick={() => { row.current = undefined; choose(true); }}>{waits.length ? "Add another task" : "Choose a task to wait for"}</Button>}
      </Fields>
      <CommandDialog
        open={choosing} onOpenChange={choose} title="Task to wait for" placeholder="Search the open tasks"
        description="Type, move with the arrow keys and choose with Enter." empty="No open task fits. Try fewer words."
        groups={(query) => findTasks(query, projects, near).map(({ label, tasks }) => ({
          label, items: tasks.map(({ task: one, beside }) => ({ id: `${one.title} ${one.id}`, label: one.title, to: one.id, before: <TaskName of={one} />, ...(beside && { detail: <ProjectLine of={beside} /> }) })),
        }))}
        finalFocus={(from) => (row.current === undefined ? from : document.getElementById(row.current))}
        onPick={({ to }) => {
          row.current = `${id}-${waits.length}`;
          set([...waits, { on: to!, ...stepFrom(steps[at]![0]), until: all.find((one) => one.id === to)?.onlyReads ? "accepted" : "merged", why: "" }]);
        }} />
      {flag !== undefined && <p className="text-muted-foreground">It ships behind the flag <code><Inert text={flag} /></code>. That stays as it is.</p>}
      {!nothing && (
        <div className="grid gap-2">
          <p>{mine && "What you set counts as yours, so the Lead cannot loosen it. "}Saving starts nothing.</p>
          {frees && <p>After that, no other task holds back <Inert text={frees[0]} />, so {frees[1]}.</p>}
          {task.startsItself?.holds && <p className="note"><b>Nothing of this task starts by itself after that,</b> until you allow it again.</p>}
          {running.length > 0 && <p className="note"><Inert text={list(running)} /> is at work and goes on. No wait stops a worker.</p>}
        </div>
      )}
      <Act change={change} shown={shown} off={outdated ? "First decide which list counts, above." : nothing ? "Nothing is changed." : long && `A reason has more than ${REASON} characters.`} onAct={(was) =>
        void change.send<Task, SetPlan>(paths.task(task.id) + "/waits", { version: was.version, ...(was.flag !== undefined && { flag: was.flag }), waits: wanted.waits }, {
          say: "Saved what this task waits for", shows: paths.read.task(task.id), sent: `waits ${task.id}`, focus: id,
        })}>Save what it waits for</Act>
    </>
  );
}

function One({ id, wait, other, first, project, steps, set, move, remove }: {
  id: string; wait: Listed; other: TaskSummary | undefined; first: string | undefined; project: Project | undefined; steps: [value: string, name: string][];
  set: (part: Partial<Listed>) => void; move: (to: ReturnType<typeof stepFrom>) => void; remove: () => void;
}) {
  return (
    <fieldset id={id} tabIndex={-1} className="grid w-full grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-3">
      <legend className="float-left w-full font-semibold">
        <Inert text={other?.title ?? "A task that is not here any more"} />
        {project && <span className="font-normal text-muted-foreground"> in <ProjectName of={project} /></span>}
      </legend>
      {other?.stage === "dropped" && <p className="note"><b>This task was dropped.</b> Whatever waits for it waits in vain.</p>}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <Field label="What waits">
          {(ids) => (
            <select {...ids} value={stepValue(wait)} onChange={(e) => move(stepFrom(e.target.value))}>
              {steps.map(([value, name]) => <option key={value} value={value}>{plain(name)}</option>)}
            </select>
          )}
        </Field>
        <Field label="Until">
          {(ids) => (
            <select {...ids} value={wait.until} onChange={(e) => set({ until: e.target.value as Point })}>
              {(Object.keys(UNTIL) as Point[]).filter((point) => !other?.onlyReads || point === wait.until || BEFORE_MERGE.includes(point)).map((point) => <option key={point} value={point}>{UNTIL[point]}</option>)}
            </select>
          )}
        </Field>
      </div>
      {!project && wait.phase !== undefined && wait.phase !== first && !BEFORE_MERGE.includes(wait.until) && (
        <p className="text-muted-foreground"><Inert text={wait.phase} /> goes on from the work before it. If that does not have the merged code, you read so beside Start, and it does not start by itself.</p>
      )}
      <Field label="Why (optional)">
        {(ids) => <input {...ids} value={wait.why} autoComplete="off" onChange={(e) => set({ why: e.target.value })} />}
      </Field>
      <Button variant="outline" className="justify-self-start" onClick={remove}>Do not wait for this</Button>
    </fieldset>
  );
}
