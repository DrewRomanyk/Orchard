import { useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import type { GoOn, InPause, Paused, PauseProject, Pausing, Project, Task, TaskSummary } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Choice, Choices } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Place, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useHandsOver, useRead } from "../ui/use.ts";
import { accountName, count, waitsThere } from "../ui/words.ts";
import { isHeld } from "./facts.ts";
import { useAccounts } from "./Limit.tsx";

// In a paused project only the owner's own taps start anything. What each tap here is about comes from the Host.

/** Where a refusal appears if its button has gone, because the project was paused or goes on meanwhile. */
const PLACE = "pause";

// Which card stands there comes from the project, and that can arrive well after the answer to the tap.
// So the card that goes hands the focus to the one that comes.
const AFTER_ASKING = ["paused", "ask-pause"] as const;
const AFTER_PACE = ["task-paused", "overview"] as const;

/** On the page of a project: the way to pause it, or what the pause holds back and the way to end it. */
export function PauseArea({ project, tasks }: { project: Project; tasks: TaskSummary[] | undefined }) {
  const [asked, setAsked] = useState(false);
  const { paused } = project;
  // It can be paused from another device too. Once it goes on, nobody asked anything here.
  if (paused && asked) setAsked(false);
  const close = () => { setAsked(false); focusOn("ask-pause"); };
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-3 font-sans text-base empty:hidden">
      <Place id={PLACE} />
      {paused ? <IsPaused project={project} paused={paused} tasks={tasks} />
        : asked ? <PauseIt project={project} cancel={close} />
        : <Button id="ask-pause" variant="outline" className="justify-self-start" onClick={() => { setAsked(true); focusOn("pausing"); }}>Pause this project</Button>}
    </div>
  );
}

const one = ({ phaseId, generation }: { phaseId: string; generation: number }) => `${phaseId} ${generation}`;

/** Who is at work: a phase with its task, or the Lead. */
function Workers({ running }: { running: Pausing["running"] }) {
  return (
    <ul className="pl-4.5">
      {running.map((worker) => (
        <li key={one(worker)}>
          {worker.taskId === undefined ? "The Lead"
            : <><Inert text={worker.name} /> of <a className="text-primary" href={href(["tasks", worker.taskId], { phase: worker.phaseId })}><Inert text={worker.title ?? "a task"} /></a></>}
        </li>
      ))}
    </ul>
  );
}

function PauseIt({ project, cancel }: { project: Project; cancel: () => void }) {
  const read = useRead(paths.read.pausing(project.id));
  const [stop, setStop] = useState(false);
  const change = useChange(PLACE);
  const box = useRef<HTMLElement>(null);
  useHandsOver(box, AFTER_ASKING);
  const now = read.value;
  const running = now?.running ?? [];
  const stops = stop && running.length > 0;
  const shown = useShown(now && { newest: now.newest, running: now.running }, {
    newest: "whether this project was paused",
    // One that ended takes nothing from what the owner read, and whoever may finish needs no list.
    running: (was, now) => (stops && now.some((worker) => !was.some((seen) => one(seen) === one(worker))) ? "who is at work" : undefined),
  });
  return (
    <section ref={box} className={cardVariants()} aria-labelledby="pausing">
      <h2 id="pausing" tabIndex={-1} className="font-sans text-lg font-semibold">Pause <Inert text={project.name} />?</h2>
      <p>Then nothing in it starts by itself, also not what you approved to start when it is ready. That waits until the project goes on. Your own taps still start work, one task at a time.</p>
      <p>Nothing in it asks you meanwhile. “Needs you” says in one line what waits.</p>
      <Wait of={read} what="who is at work">
        {() => running.length === 0 ? <p>Nobody is at work in it now.</p> : (
          <fieldset>
            <legend className="font-semibold">{running.length === 1 ? "One is at work now. What about it?" : `${running.length} are at work now. What about them?`}</legend>
            <Workers running={running} />
            <Choices className="mt-2">
              <Choice group="pause" checked={!stop} onChoose={() => setStop(false)} title={running.length === 1 ? "Let it finish" : "Let them finish"}>
                Nothing starts after that. A worker that asks something then waits quietly for your answer.
              </Choice>
              <Choice group="pause" checked={stop} onChoose={() => setStop(true)} title={running.length === 1 ? "Stop it now" : "Stop them now"}>
                What was saved is kept. Anything newer is set aside as unfinished. What was used so far still counts, on your plan or on the bill.
              </Choice>
            </Choices>
          </fieldset>
        )}
      </Wait>
      <div className="btns">
        <Act look={stops ? "stop" : "go"} change={change} shown={shown} onAct={(was) =>
          void change.send<Project, PauseProject>(paths.project(project.id) + "/pause", {
            newest: was.newest, ...(stops && { stops: was.running.map(({ phaseId, generation }) => ({ phaseId, generation })) }),
          }, { say: `${project.name} is paused`, focus: "paused" })}>
          Pause{stops && ` and stop ${running.length === 1 ? "it" : "them"}`}
        </Act>
        <Button variant="outline" onClick={cancel}>Not now</Button>
      </div>
    </section>
  );
}

function IsPaused({ project, paused, tasks }: { project: Project; paused: Paused; tasks: TaskSummary[] | undefined }) {
  const read = useRead(paths.read.pausing(project.id));
  const there = useRead(paths.read.inbox).value?.paused.find(({ projectId }) => projectId === project.id);
  const running = read.value?.running ?? [];
  const box = useRef<HTMLElement>(null);
  useHandsOver(box, "ask-pause");
  const goOn = paused.goesOn.flatMap((id) => tasks?.find((task) => task.id === id) ?? []);
  return (
    <section ref={box} className={cardVariants()} aria-labelledby="paused">
      <h2 id="paused" tabIndex={-1} className="font-sans text-lg font-semibold"><Inert text={project.name} /> is paused</h2>
      <p>Paused by <Inert text={paused.by} />, <When at={paused.at} />. Nothing in it starts by itself, and nothing in it asks you.</p>
      {running.length > 0 && <div><p>Still at work:</p><Workers running={running} /></div>}
      {goOn.length > 0 && (
        <div>
          <p>{goOn.length === 1 ? "This task goes on" : "These tasks go on"} all the same:</p>
          <ul className="pl-4.5">{goOn.map(({ id, title }) => <li key={id}><a className="text-primary" href={href(["tasks", id])}><Inert text={title} /></a></li>)}</ul>
        </div>
      )}
      {there && <p>{waitsThere(there)} here. Once the project goes on, {there.questions + there.others === 1 ? "it asks" : "they ask"} you again.</p>}
      {/* The list from before the pause can still be here. What it leaves out is no news to the owner. */}
      <Wait of={read} what="what starts then">{(pausing) => pausing.newest === paused.number && <Ends project={project} paused={paused} starts={pausing.starts} />}</Wait>
    </section>
  );
}

/** What starts right after the tap stands above it, because each of these uses a plan or costs money. */
function Ends({ project, paused, starts }: { project: Project; paused: Paused; starts: Pausing["starts"] }) {
  const change = useChange(PLACE);
  const accounts = useAccounts().value;
  const shown = useShown({ pause: paused.number, starts }, { pause: "the pause", starts: "what starts then" });
  return (
    <>
      {starts.length > 0 && (
        <div id="starts-then">
          <p><b>{starts.length === 1 ? "One agent starts" : `${starts.length} agents start`} as soon as you tap,</b> because you approved that before:</p>
          <ul className="pl-4.5">
            {starts.map((next) => (
              <li key={next.phaseId}>
                <Inert text={next.name} /> of <a className="text-primary" href={href(["tasks", next.taskId])}><Inert text={next.title} /></a>, on <Inert text={accountName(accounts, next.accountId)} />. You approved it <When at={next.at} />.
                {next.detail !== undefined && <> <b>Not at once:</b> <Inert text={next.detail} /></>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Act look="go" change={change} shown={shown} onAct={(was) =>
        void change.send<Project, GoOn>(paths.project(project.id) + "/go-on", {
          pause: was.pause, starts: was.starts.map(({ phaseId, approval }) => ({ phaseId, approval })),
        }, { say: `${project.name} goes on`, focus: "ask-pause" })}>
        Go on{starts.length > 0 && ` and start ${count(starts.length, "agent")}`}
      </Act>
    </>
  );
}

/** On the page of a task in a paused project: whether the pause counts for it, and the tap that changes that. */
export function PausedTask({ task, project }: { task: Task; project: Project | undefined }) {
  if (!project?.paused || task.stage === "dropped") return null;
  const held = isHeld(task, project);
  // Once it goes on, or is held again, this asks something else. A start further down can do that too.
  return <Pace key={held ? "held" : "goes on"} task={task} project={project} paused={project.paused} held={held} />;
}

function Pace({ task, project, paused, held }: { task: Task; project: Project; paused: Paused; held: boolean }) {
  const change = useChange();
  const box = useRef<HTMLElement>(null);
  useHandsOver(box, AFTER_PACE);
  const shown = useShown({ pause: paused.number, pace: task.pace }, {
    pause: "the pause", pace: "what you said about this task while its project is paused",
  });
  return (
    <section ref={box} className={cardVariants()} aria-labelledby="task-paused">
      <h3 id="task-paused" tabIndex={-1} className="text-lg font-semibold">{held ? <><Inert text={project.name} /> is paused</> : "This task goes on"}</h3>
      {held
        ? <p>Paused by <Inert text={paused.by} />, <When at={paused.at} />. Nothing of this task starts by itself. You can let this one go on while the others stay paused. {task.startsItself?.holds ? "What you approved to start by itself then starts once it is ready." : "That tap starts nothing."}</p>
        : <p><Inert text={project.name} /> is paused, but not for this task. You let it go on, or you started something in it.</p>}
      <Act change={change} shown={shown} onAct={(was) =>
        void change.send<Task, InPause>(paths.task(task.id) + (held ? "/go-on" : "/hold"), was, {
          say: held ? "This task goes on" : "This task is held again", shows: paths.read.task(task.id), focus: "task-paused",
        })}>{held ? "Let this task go on" : "Hold it again"}</Act>
      {!held && <p className="text-muted-foreground">Holding it stops nothing that runs. Nothing else of it starts by itself then.</p>}
    </section>
  );
}

/** Under "Needs you": what waits in paused projects, in one quiet line for each. */
export function PausedThere({ projects, only }: { projects: Project[] | undefined; only: string | undefined }) {
  const all = useRead(paths.read.inbox).value?.paused.filter(({ projectId }) => only === undefined || projectId === only) ?? [];
  return all.length > 0 && (
    <ul aria-label="Paused projects" className="list-none text-muted-foreground">
      {all.map((there) => {
        const project = projects?.find(({ id }) => id === there.projectId);
        return (
          <li key={there.projectId}>
            <a className="py-1 text-primary touch:py-3" href={href(["projects", there.projectId])}>{project ? <Inert text={project.name} /> : "A project"}</a> is paused. {waitsThere(there)} there.
          </li>
        );
      })}
    </ul>
  );
}
