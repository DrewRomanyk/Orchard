import { useId, useState } from "react";
import * as paths from "../api/paths.ts";
import type { NewWait, Point, Project, SetPlan, StepKind, Task, TaskSummary } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { Fields, useEdit } from "../ui/form.tsx";
import { Act, Field, More, Wait } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useRead } from "../ui/use.ts";
import { list } from "../ui/words.ts";
import { WaitList } from "./Waits.tsx";

/** As in `plans.rs` of the Host. */
const MOST = 20;
const REASON = 300;

const UNTIL: Record<Point, string> = {
  design_approved: "Its design is approved", accepted: "It is accepted", merged: "It is merged", flag_some: "Its flag is on for some people",
  flag_everyone: "Its flag is on for everyone", done: "It is done: merged, and on for everyone if it has a flag",
};

type Listed = Required<Pick<NewWait, "on" | "step" | "until" | "why">> & Pick<NewWait, "phase">;
interface Plan { waits: Listed[] }

const saved = (task: Task): Plan => ({ waits: task.plan.waits.map(({ on, step, phase, until, why }) => ({ on, step, ...(phase !== undefined && { phase }), until, why })) });
const trimmed = ({ waits }: Plan): Plan => ({ waits: waits.map((wait) => ({ ...wait, why: wait.why.trim() })) });

/** The way to change what a task that is not finished waits for. */
export function ChangeWaits({ task }: { task: Task }) {
  return <More title={task.plan.waits.length ? "Change what it waits for" : "Let it wait for another task"}>{() => <Change task={task} />}</More>;
}

function Change({ task }: { task: Task }) {
  const tasks = useRead(paths.read.allTasks);
  const projects = useRead(paths.read.projects).value;
  return <Wait of={tasks} what="the other tasks">{(all) => <Form task={task} all={all} projects={projects ?? []} />}</Wait>;
}

/** A step as the value of a choice. A phase can have any name, also that of another step. */
const stepValue = ({ step, phase }: Pick<NewWait, "step" | "phase">) => (step === "phase" ? `phase ${phase}` : step);
const stepFrom = (value: string): { step: StepKind; phase?: string } => (value.startsWith("phase ") ? { step: "phase", phase: value.slice(6) } : { step: value as StepKind });

/** The step that the task is at. A wait for one that is over would hold back this one all the same. */
function now(task: Task) {
  const phase = task.phaseDetails.find((p) => p.status !== "done");
  return !task.design.publication ? stepFrom("designing") : phase ? { step: "phase" as const, phase: phase.name } : stepFrom("merging");
}

function Form({ task, all, projects }: { task: Task; all: TaskSummary[]; projects: Project[] }) {
  const id = useId();
  const change = useChange();
  const { now: { waits }, wanted, nothing, outdated, edit, goOn, drop } = useEdit(`waits ${task.id}`, saved(task), trimmed, change);
  const [chosen, choose] = useState("");
  // Another list is said above the form. The owner then decides which one counts.
  const shown = useShown({ version: task.plan.version, flag: task.plan.flag }, { version: () => undefined, flag: "the flag it ships behind" });
  const set = (next: Listed[]) => edit({ waits: next });
  const titleOf = (on: string) => all.find((one) => one.id === on)?.title ?? "A task that is not here any more";
  const others = all.filter((one) => one.id !== task.id && (one.stage === "open" || one.stage === "on_its_way"));
  const groups = [...new Set([task.projectId, ...others.map((one) => one.projectId)])].map((project) => ({ project, tasks: others.filter((one) => one.projectId === project) }));
  const running = task.phaseDetails.filter((p) => p.status === "working").map((p) => p.name);
  const long = wanted.waits.find(({ why }) => [...why].length > REASON);
  const add = () => {
    if (!others.some((one) => one.id === chosen)) return;
    set([...waits, { on: chosen, ...now(task), until: "merged", why: "" }]);
    choose("");
    focusOn(`${id}-${waits.length}`);
  };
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
        {waits.map((wait, i) => (
          <One key={i} id={`${id}-${i}`} title={titleOf(wait.on)} wait={wait} task={task}
            set={(part) => set(waits.map((one, at) => (at === i ? { ...one, ...part } : one)))}
            move={(to) => set(waits.map(({ phase: _, ...one }, at) => (at === i ? { ...one, ...to } : waits[at]!)))}
            remove={() => { set(waits.filter((_, at) => at !== i)); focusOn(id); }} />
        ))}
        {waits.length >= MOST ? <p>A task can wait for at most {MOST} things.</p> : others.length === 0 ? <p>There is no other task that is open.</p> : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <Field label={waits.length ? "Another task to wait for" : "Task to wait for"}>
              {(ids) => (
                <select {...ids} value={chosen} onChange={(e) => choose(e.target.value)}>
                  <option value="">Choose a task</option>
                  {groups.map(({ project, tasks }) => tasks.length > 0 && (
                    <optgroup key={project} label={plain(projects.find((one) => one.id === project)?.name ?? "Another project")}>
                      {tasks.map((one) => <option key={one.id} value={one.id}>{plain(one.title)}</option>)}
                    </optgroup>
                  ))}
                </select>
              )}
            </Field>
            <Button variant="outline" className="min-h-11 justify-self-start" disabled={!chosen} onClick={add}>Add it to the list</Button>
          </div>
        )}
      </Fields>
      {!nothing && (
        <div className="grid gap-2">
          <p>What you set counts as yours, so the Lead cannot loosen it. Saving starts nothing.</p>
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

function One({ id, title, wait, task, set, move, remove }: {
  id: string; title: string; wait: Listed; task: Task; set: (part: Partial<Listed>) => void; move: (to: ReturnType<typeof stepFrom>) => void; remove: () => void;
}) {
  return (
    <fieldset id={id} tabIndex={-1} className="grid w-full grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-3">
      <legend className="float-left w-full font-semibold"><Inert text={title} /></legend>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        <Field label="What waits">
          {(ids) => (
            <select {...ids} value={stepValue(wait)} onChange={(e) => move(stepFrom(e.target.value))}>
              <option value="designing">Designing</option>
              {task.phaseDetails.map((p) => <option key={p.id} value={`phase ${p.name}`}>{plain(p.name)}</option>)}
              <option value="merging">Merging, which you do</option>
            </select>
          )}
        </Field>
        <Field label="Until">
          {(ids) => (
            <select {...ids} value={wait.until} onChange={(e) => set({ until: e.target.value as Point })}>
              {(Object.keys(UNTIL) as Point[]).map((point) => <option key={point} value={point}>{UNTIL[point]}</option>)}
            </select>
          )}
        </Field>
      </div>
      <Field label="Why (optional)">
        {(ids) => <input {...ids} value={wait.why} autoComplete="off" onChange={(e) => set({ why: e.target.value })} />}
      </Field>
      <Button variant="outline" className="justify-self-start" onClick={remove}>Do not wait for this</Button>
    </fieldset>
  );
}
