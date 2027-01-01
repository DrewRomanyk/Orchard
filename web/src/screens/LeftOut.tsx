import { useApprovalLinks } from "./TaskAccess.tsx";
import { Commit } from "../ui/comparison.tsx";
import * as paths from "../api/paths.ts";
import type { BringBack, LeaveOut, Task, WaitLine } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act } from "../ui/parts.tsx";
import type { OneChange } from "../ui/changes.ts";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";
import { list } from "../ui/words.ts";
import { Effects, endingFacts } from "./Wish.tsx";
import { delivered } from "./Drop.tsx";
import { approved, designChanged, LEFT_OUT, leftOut } from "./facts.ts";
import { ToTask, useOthers } from "./Waits.tsx";

interface Waiting { id: string; title: string; waits: Pick<WaitLine, "until" | "says">[] }

/** The tasks that this one still holds back, once all of them are here. */
function useWaiting(task: Task): Waiting[] | undefined {
  const all = useOthers(task.waitedForBy.length > 0);
  if (task.waitedForBy.length === 0) return [];
  return all?.flatMap(({ id, title, waits }) => {
    const its = waits.filter(({ on }) => on === task.id).map(({ until, says }) => ({ until, says }));
    return its.length ? [{ id, title, waits: its }] : [];
  });
}

/** Whether the accepted result is merged, as far as anybody knows. */
const wasMerged = (task: Task) => task.plan.merged.includes(delivered(task) ?? "");

/** The names of the phases that the owner can go on without now. */
export const restOf = (task: Task): string | undefined => task.rest && list(task.phaseDetails.filter((p) => task.rest!.phaseIds.includes(p.id)).map((p) => p.name));

export function GoOn({ task, rest }: { task: OneChange; rest: NonNullable<Task["rest"]> }) {
  const change = useChange();
  const waiting = useWaiting(task);
  const last = task.phaseDetails.find((p) => p.result?.id === rest.resultId);
  const phases = task.phaseDetails.filter((p) => rest.phaseIds.includes(p.id)).map(({ id, name }) => ({ id, name }));
  const shown = useShown(waiting && { design: approved(task), rest, effects: endingFacts(task.afterEnding), commit: last?.result?.commit, phases, waiting }, {
    design: designChanged, effects: "what going on does", rest: "what you would go on without", commit: "the accepted commit", phases: "the names of its phases",
    waiting: (was, now) => (now.some(({ id, waits }) => waits.some(({ says }) => !was.find((other) => other.id === id)?.waits.some((one) => one.says === says))) ? "the tasks that wait for this one" : undefined),
  });
  const frees = waiting?.some(({ waits }) => waits.some(({ until }) => until === "accepted"));
  const names = list(phases.map((p) => p.name));
  const title = <>Go on without <Inert text={names} /></>;
  return (
      <>
        <p>No agent does <Inert text={names} />. {task.change ? "This change" : "The task"} then counts as accepted with the result of <Inert text={last?.name ?? "the phase before"} />{last?.result && <> at <Commit task={task} phase={last} commit={last.result.commit} /></>}. The task says that {phases.length === 1 ? "this was" : "these were"} left out, and so does the text that Orchard proposes for a pull request.</p>
        <p>You can bring {phases.length === 1 ? "it" : "them"} back until something of {task.change ? "the change" : "the task"} was sent or merged.</p>
        {waiting && waiting.length > 0 && (
          <div className="note">
            {frees
              ? <p><b>Agents may start right after this.</b> A phase that only waited for this starts, if you let it start by itself. These tasks wait for this one:</p>
              : <p>These tasks wait for more than that. From then on Orchard looks whether this one is merged, so if it is already, agents may start:</p>}
            <ul className="pl-4.5">{waiting.map(({ id, title, waits }) => <li key={id}><ToTask id={id} title={title} />. <span className="text-sm"><Inert text={waits.map(({ says }) => says).join(" ")} /></span></li>)}</ul>
          </div>
        )}
        {task.afterEnding && <Effects after={task.afterEnding} tap="accept" title="After you go on" />}
        <Act change={change} shown={shown} onAct={(was) =>
          void change.send<Task, LeaveOut>(paths.task(task.id) + "/leave-out", { rest: was.rest, effects: was.effects }, {
            say: `You went on without ${names}`, shows: paths.read.task(task.id), focus: "title",
          })}><span>{title}</span></Act>
      </>
  );
}

/** The names of the phases that the owner went on without and can bring back. Not once something was sent or merged like this. */
export const comesBack = (task: OneChange): string | undefined =>
  (task.leftOut && !task.change?.out && !task.leftOut.sent && !wasMerged(task) && task.stage !== "dropped" ? list(leftOut(task)!.phases) : undefined);

export function BringItBack({ task, left }: { task: Task; left: NonNullable<Task["leftOut"]> }) {
  const change = useChange();
  const { phases } = leftOut(task)!;
  const it = phases.length === 1 ? "it" : "them";
  const links = useApprovalLinks(task);
  const shown = useShown({ id: left.id, ...links.facts }, { id: LEFT_OUT, ...links.names });
  return (
    <>
      {links.lines}
      <p>An agent can do {it} then.{task.startsBefore && " Nothing starts by itself with that, also not what you let start before. You can let it start again."}</p>
      {task.waitedForBy.length > 0 && <p>Whatever waits until this task is accepted waits again. A worker that has begun goes on.</p>}
      <Act change={change} shown={shown} onAct={(was) =>
        void change.send<Task, BringBack>(paths.task(task.id) + "/bring-back", { leftOut: was.id, ...(was.access.length && { access: was.access }) }, {
          say: `${list(phases)} ${phases.length === 1 ? "is" : "are"} back. Nothing has started.`, shows: paths.read.task(task.id), focus: "title",
        })}><span>Bring {it} back</span></Act>
    </>
  );
}
