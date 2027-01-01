import { useEffect, useId, useRef, useState, type RefObject } from "react";
import * as paths from "../api/paths.ts";
import type { NewWait, Point, Project, SetPlan, StepKind, Task, TaskSummary } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { SearchMenu, SearchRows, type FoundGroup } from "../components/command.tsx";
import { findTasks } from "../frame/find.ts";
import { Inert } from "../text/Text.tsx";
import { textAt } from "../ui/design.ts";
import { Fields, useEdit } from "../ui/form.tsx";
import { useDeciding } from "../ui/deciding.tsx";
import { Act, Field, Wait } from "../ui/parts.tsx";
import { ProjectLine, ProjectName, TaskName } from "../ui/project.tsx";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useRead, type Change } from "../ui/use.ts";
import { everyStep } from "../ui/optional.ts";
import { isFinished, list } from "../ui/words.ts";
import { OneOf } from "./Choices.tsx";
import { WaitList } from "./Waits.tsx";

/** As in `plans.rs` of the Host. */
const MOST = 20;
const REASON = 300;
const COUNTS_AS_YOURS = "What you set counts as yours, so the Lead cannot loosen it. ";

const UNTIL: Record<Point, string> = {
  design_approved: "It is approved", accepted: "It is accepted", merged: "It is merged", flag_some: "Its flag is on for some people",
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

/** Every step in the order in which the task takes them, as the value of a choice, and which one it is at. A wait can stand at one that was left out since. */
function stepsOf(task: Task): { steps: { value: string; name: string; out?: boolean }[]; at: number } {
  const all = everyStep(task);
  const open = all.findIndex((p) => "status" in p && !isFinished(p));
  return {
    steps: [{ value: "designing", name: `Writing the ${textAt(task, "design").word}` }, ...all.map((p) => ("status" in p ? { value: `phase ${p.name}`, name: p.name } : { value: `phase ${p.name}`, name: `${p.name} (left out)`, out: true })), { value: "merging", name: "Merging, which you do" }],
    at: !task.design.publication ? 0 : open < 0 ? all.length + 1 : open + 1,
  };
}

/** Every point but these comes after the merge. */
const BEFORE_MERGE: Point[] = ["design_approved", "accepted"];

/** The very same wait, whatever its reason is. */
const samePoint = (one: Listed, other: Listed) => one.on === other.on && one.until === other.until && stepValue(one) === stepValue(other);

/** What stands in the way of the step that the task is at, and what the owner can do there once no other task does. */
const freed = (task: Task): [step: string, then: string] | undefined => {
  const phase = task.phaseDetails.find((p) => !isFinished(p));
  return !task.design.publication ? [`Writing the ${textAt(task, "design").word}`, `you can approve its ${textAt(task, "design").word}`] : !phase ? ["Merging", "you can merge it"]
    : phase.status === "blocked" ? [phase.name, "you can start it"] : undefined;
};

/** The tasks that this one can wait for, those of its own project first. */
function othersOf(task: Task, all: TaskSummary[]): TaskSummary[] {
  const others = all.filter((one) => one.id !== task.id && (one.stage === "open" || one.stage === "on_its_way"));
  return [...others.filter((one) => one.projectId === task.projectId), ...others.filter((one) => one.projectId !== task.projectId)];
}

/** What is meant if nobody says more. A task that only reads is never merged. */
const endOf = (other: TaskSummary | undefined): Point => (other?.followEnded !== undefined ? "done" : other?.onlyReads ? "accepted" : "merged");

const rowsOf = (query: string, projects: Project[], tasks: TaskSummary[], off: (one: TaskSummary) => string | undefined = () => undefined): FoundGroup[] => findTasks(query, projects, tasks).map(({ label, tasks }) => ({
  label, items: tasks.map(({ task: one, beside }) => ({ id: one.id, label: one.title, to: one.id, off: off(one), before: <TaskName of={one} />, ...(beside && { detail: <ProjectLine of={beside} /> }) })),
}));

/** For a task that waits for nothing: one tap lets it wait, from the step it is at and until the other one is merged. `form` opens the rest of what one can say. */
export function WaitMenu({ task, open, close, button, form }: { task: Task; open: boolean; close: () => void; button: RefObject<HTMLElement | null>; form: () => void }) {
  const change = useChange("task");
  return (
    <SearchMenu open={open} onOpenChange={(is) => { if (!is) close(); }} title="Task to wait for" button={button} align="end">
      {() => <WaitRows task={task} change={change} close={close} form={form} />}
    </SearchMenu>
  );
}

function WaitRows({ task, change, close, form }: { task: Task; change: Change; close: () => void; form: () => void }) {
  const [tasks, could, projects] = [useRead(paths.read.allTasks), useRead(paths.read.couldWait(task.id)), useRead(paths.read.projects)];
  // The rows stay as they were when this opened, so none comes under a finger. What does not go any more says so.
  const [all, keep] = useState<TaskSummary[]>();
  if (!all && tasks.value && could.value && projects.value) keep(othersOf(task, tasks.value));
  const { flag } = task.plan;
  const at = could.value && { step: could.value.step, ...(could.value.phase !== undefined && { phase: could.value.phase }) };
  const field = useId();
  const [over, end] = useState(false);
  const shown = useShown(at && { version: task.plan.version, flag, starts: task.startsBefore ?? { number: 0, holds: false }, at }, {
    version: "what this task waits for", flag: "the flag it ships behind", at: "the step it is at", starts: (_, now) => (now.holds ? "what starts by itself" : undefined),
  });
  // Its answer can be lost. Once the task waits as the owner said, that is no news to them.
  const [sent, send] = useState<string>();
  const there = sent !== undefined && !change.busy && task.plan.waits.some(({ on }) => on === sent);
  useEffect(() => { if (there) { end(true); close(); } }, [there]);
  const { off, says } = useDeciding(change, shown, field, over || there);
  const why = (one: TaskSummary) => {
    const now = tasks.value?.find(({ id }) => id === one.id);
    return !now ? "It is not here any more." : now.stage === "dropped" ? "It was dropped." : now.stage === "done" ? "It is done." : could.value?.not.find(({ taskId }) => taskId === one.id)?.why;
  };
  const step = at && (at.step === "designing" ? `Writing the ${textAt(task, "design").word}` : at.step === "merging" ? "Merging" : at.phase!);
  const running = task.phaseDetails.filter((p) => p.status === "working").map((p) => p.name);
  const refusal = [tasks, could, projects].find((one) => one.value === undefined && one.refusal)?.refusal;
  return (
    <SearchRows
      title="Task to wait for" placeholder="Wait for which task?" empty={all?.length ? "No open task fits. Try fewer words." : "There is no other task that is open."}
      waits={all ? undefined : <Wait of={refusal ? { refusal } : {}} what="the other tasks">{() => null}</Wait>}
      groups={(query) => rowsOf(query, projects.value ?? [], all ?? [], why)}
      off={off !== undefined}
      last={[{ id: "form", label: "Set the step and the point yourself…", opens: true }]}
      onPick={({ to }) => {
        const { facts } = shown;
        if (to === undefined) return form();
        if (!facts || !all) return;
        const until = endOf(all.find((one) => one.id === to));
        send(to);
        void change.send<Task, SetPlan>(paths.task(task.id) + "/waits", { version: facts.version, ...(facts.flag !== undefined && { flag: facts.flag }), waits: [{ on: to, ...facts.at, until }] }, {
          say: "Saved what this task waits for", shows: paths.read.task(task.id), done: () => { end(true); close(); },
        });
      }}
      foot={(
        <>
          {step !== undefined && all && all.length > 0 && <p id={field} tabIndex={-1} className="text-muted-foreground"><Inert text={step} /> and every step after it wait until the task you tap is merged{all.some((one) => one.onlyReads && one.followEnded === undefined) && ", or accepted for a one-off review"}{all.some((one) => one.followEnded !== undefined) && ", or ended for a review that follows a pull request"}. {COUNTS_AS_YOURS}Saving starts nothing.{task.startsItself?.holds && <> <b>Nothing of this task starts by itself after that,</b> until you allow it again.</>}{running.length > 0 && <> <Inert text={list(running)} /> is at work and goes on.</>}</p>}
          {says}
        </>
      )}
    />
  );
}

function Form({ task, all, projects }: { task: Task; all: TaskSummary[]; projects: Project[] }) {
  const id = useId();
  const change = useChange();
  const { now: { waits }, wanted, nothing, outdated, edit, goOn, drop } = useEdit(`waits ${task.id}`, saved(task), trimmed, change);
  const [choosing, choose] = useState(false);
  /** The row of the task that was just chosen. Its first field takes the focus. */
  const row = useRef<string>(undefined);
  const adds = useRef<HTMLButtonElement>(null);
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
  const placeOf = (wait: Listed) => steps.findIndex(({ value }) => value === stepValue(wait));
  const own = (one: TaskSummary) => one.projectId === task.projectId;
  const near = othersOf(task, all);
  const running = task.phaseDetails.filter((p) => p.status === "working").map((p) => p.name);
  const long = wanted.waits.find(({ why }) => [...why].length > REASON);
  const mine = wanted.waits.some((one) => !saved(task).waits.some((other) => samePoint(one, other)));
  // Only what the Host said about a point is known here. Nothing is said about a wait whose point it was not asked for.
  const reached = (wait: Listed) => task.plan.waits.some((one) => one.on === wait.on && one.until === wait.until && one.reads === "reached");
  const frees = task.plan.says !== undefined && wanted.waits.every((wait) => placeOf(wait) > at || reached(wait)) ? freed(task) : undefined;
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
              // A step that is over or left out holds back the next one all the same, so it is only shown where it was set before.
              steps={steps.filter(({ value, out }, place) => (place >= at && !out) || value === stepValue(wait))}
              set={(part) => set(waits.map((one, place) => (place === i ? { ...one, ...part } : one)))}
              move={(to) => set(waits.map((one, place) => { const { phase: _, ...rest } = one; return place === i ? { ...rest, ...to } : one; }))}
              remove={() => { set(waits.filter((_, place) => place !== i)); focusOn(id); }} />
          );
        })}
        {waits.length >= MOST ? <p>A task can wait for at most {MOST} things.</p> : near.length === 0 ? <p>There is no other task that is open.</p>
          : <Button ref={adds} variant="outline" className="min-h-11 justify-self-start" onClick={() => { row.current = undefined; choose(true); }}>{waits.length ? "Add another task" : "Choose a task to wait for"}</Button>}
      </Fields>
      <SearchMenu open={choosing} onOpenChange={choose} title="Task to wait for" button={adds} finalFocus={() => (row.current === undefined ? adds.current : document.getElementById(row.current))}>
        {() => (
          <SearchRows title="Task to wait for" placeholder="Search the open tasks" empty="No open task fits. Try fewer words." groups={(query) => rowsOf(query, projects, near)} onPick={({ to }) => {
            row.current = `${id}-${waits.length}`;
            choose(false);
            set([...waits, { on: to!, ...stepFrom(steps[at]!.value), until: endOf(all.find((one) => one.id === to)), why: "" }]);
          }} />
        )}
      </SearchMenu>
      {flag !== undefined && <p className="text-muted-foreground">It ships behind the flag <code><Inert text={flag} /></code>. That stays as it is.</p>}
      {!nothing && (
        <div className="grid gap-2">
          <p>{mine && COUNTS_AS_YOURS}Saving starts nothing.</p>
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
  id: string; wait: Listed; other: TaskSummary | undefined; first: string | undefined; project: Project | undefined; steps: { value: string; name: string }[];
  set: (part: Partial<Listed>) => void; move: (to: ReturnType<typeof stepFrom>) => void; remove: () => void;
}) {
  return (
    <fieldset id={id} tabIndex={-1} className="grid w-full grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-3">
      <legend className="float-left w-full font-semibold">
        <Inert text={other?.title ?? "A task that is not here any more"} />
        {project && <span className="font-normal text-muted-foreground"> in <ProjectName of={project} /></span>}
      </legend>
      {other?.stage === "dropped" && <p className="note"><b>This task was dropped.</b> Whatever waits for it waits in vain.</p>}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 @lg:grid-cols-2">
        <Field label="What waits">
          {({ id }) => <OneOf id={id} label="What waits" options={steps} value={stepValue(wait)} onChange={(value) => move(stepFrom(value))} />}
        </Field>
        <Field label="Until">
          {({ id }) => (
            <OneOf id={id} label="Until" value={wait.until} onChange={(until) => set({ until })}
              options={(Object.keys(UNTIL) as Point[]).filter((point) => !other?.onlyReads || point === wait.until || BEFORE_MERGE.includes(point) || point === "done" && other.followEnded !== undefined).map((value) => ({ value, name: value === "done" && other?.followEnded !== undefined ? "The review task ends" : UNTIL[value] }))} />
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
