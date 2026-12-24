import * as paths from "../api/paths.ts";
import type { BringBack, LeaveOut, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, More, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";
import { list, short } from "../ui/words.ts";
import { approved, designChanged, LEFT_OUT } from "./facts.ts";
import { ToTask, useOthers } from "./Waits.tsx";

const HEAD = "left-out";

interface Waiting { id: string; title: string; says: string[] }

/** The tasks that this one still holds back, once all of them are here. */
function useWaiting(task: Task): Waiting[] | undefined {
  const all = useOthers(task.waitedForBy.length > 0);
  if (task.waitedForBy.length === 0) return [];
  return all?.flatMap(({ id, title, waits }) => {
    const says = waits.flatMap((wait) => (wait.on === task.id && wait.says !== undefined ? [wait.says] : []));
    return says.length ? [{ id, title, says }] : [];
  });
}

/** The way on without the last phases, if those only read, and what the owner said about them. */
export function LeftOutPart({ task }: { task: Task }) {
  if (task.stage === "dropped") return null;
  if (task.leftOut) return <Without key={task.leftOut.id} task={task} left={task.leftOut} />;
  return task.rest ? <GoOn task={task} rest={task.rest} /> : null;
}

function GoOn({ task, rest }: { task: Task; rest: NonNullable<Task["rest"]> }) {
  const change = useChange();
  const waiting = useWaiting(task);
  const last = task.phaseDetails.find((p) => p.result?.id === rest.resultId);
  const phases = task.phaseDetails.filter((p) => rest.phaseIds.includes(p.id)).map(({ id, name }) => ({ id, name }));
  const shown = useShown(waiting && { design: approved(task), rest, commit: last?.result?.commit, phases, waiting }, {
    design: designChanged, rest: "what you would go on without", commit: "the accepted commit", phases: "the names of its phases",
    waiting: (was, now) => (now.some(({ id, says }) => says.some((one) => !was.find((other) => other.id === id)?.says.includes(one))) ? "the tasks that wait for this one" : undefined),
  });
  const names = list(phases.map((p) => p.name));
  const title = <>Go on without <Inert text={names} /></>;
  return (
    <More title={title}>{() => (
      <>
        <p>No agent does <Inert text={names} />. The task then counts as accepted with the result of <Inert text={last?.name ?? "the phase before"} />{last?.result && <> at <code>{short(last.result.commit)}</code></>}. Orchard says everywhere that {phases.length === 1 ? "this was" : "these were"} left out, also in the text it proposes for a pull request.</p>
        <p>You can bring {phases.length === 1 ? "it" : "them"} back until something of the task was sent.</p>
        {waiting && waiting.length > 0 && (
          <div className="note">
            <p><b>Agents may start right after this.</b> A phase that only waited for this starts, if you let it start by itself. These tasks wait for this one:</p>
            <ul className="pl-4.5">{waiting.map(({ id, title, says }) => <li key={id}><ToTask id={id} title={title} />. <span className="text-sm"><Inert text={says.join(" ")} /></span></li>)}</ul>
          </div>
        )}
        <Act change={change} shown={shown} onAct={(was) =>
          void change.send<Task, LeaveOut>(paths.task(task.id) + "/leave-out", { rest: was.rest }, {
            say: `You went on without ${names}`, shows: paths.read.task(task.id), focus: HEAD,
          })}><span>{title}</span></Act>
      </>
    )}</More>
  );
}

function Without({ task, left }: { task: Task; left: NonNullable<Task["leftOut"]> }) {
  const change = useChange();
  const phases = task.phaseDetails.filter((p) => left.phaseIds.includes(p.id));
  const names = list(phases.map((p) => p.name));
  const it = phases.length === 1 ? "it" : "them";
  const shown = useShown({ id: left.id }, { id: LEFT_OUT });
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 border-t border-border pt-4 font-sans text-base" aria-labelledby={HEAD}>
      <h3 id={HEAD} tabIndex={-1} className="font-semibold">Accepted, without <Inert text={names} /></h3>
      <p>No agent did <Inert text={names} />. <Inert text={left.by} /> went on without {it}, <When at={left.at} />.</p>
      {left.sent ? <p className="text-muted-foreground">Something of the task was sent like this, or can have been. So you cannot bring {it} back, unless you reopen the phase before.</p> : (
        <>
          {task.waitedForBy.length > 0 && <p>If you bring {it} back, whatever waits until this task is accepted waits again. A worker that has begun goes on.</p>}
          <Act change={change} shown={shown} onAct={(was) =>
            void change.send<Task, BringBack>(paths.task(task.id) + "/bring-back", { leftOut: was.id }, {
              say: `${names} ${phases.length === 1 ? "is" : "are"} back. Nothing has started.`, shows: paths.read.task(task.id), focus: `phase-${phases[0]?.id}`,
            })}><span>Bring {it} back</span></Act>
        </>
      )}
    </section>
  );
}
