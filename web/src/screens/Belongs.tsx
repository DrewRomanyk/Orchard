import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { InitiativeSummary, MoveTask, Task } from "../api/types.ts";
import { Choice, Choices } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, More } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useRead, type Change } from "../ui/use.ts";

const over = ({ state }: InitiativeSummary) => state === "completing" || state === "completed";
const named = (one: InitiativeSummary | undefined) => one && { id: one.id, name: one.name, goal: one.goal };

/** Which initiative of its project a task belongs to, and the way to another one. */
export function Belongs({ task }: { task: Task }) {
  const all = useRead(paths.read.initiatives).value?.filter((one) => one.projectId === task.projectId);
  // The task can be newer than the list. Until its initiative has a name, nothing can be said about it.
  if (!all?.length || (task.initiativeId !== undefined && !all.some((one) => one.id === task.initiativeId))) return null;
  return <More title={task.initiativeId === undefined ? "Put it into an initiative" : "Move it to another initiative"}>{() => <Move task={task} all={all} />}</More>;
}

function Move({ task, all }: { task: Task; all: InitiativeSummary[] }) {
  const now = all.find((one) => one.id === task.initiativeId);
  const [chosen, choose] = useState<string | null>();
  // It outlives a choice, so what it sends is never sent twice.
  const change = useChange();
  const open = all.filter((one) => !over(one));
  if (now && over(now)) {
    return <p>Its initiative <a className="text-primary" href={href(["initiatives", now.id])}><Inert text={now.name} /></a> is complete. Open that again first, then this task can be moved.</p>;
  }
  if (!open.length) return <p>Every initiative of this project is complete. Create a new one, or open one again.</p>;
  // One that was completed meanwhile is no choice any more. Then the owner chooses again.
  const to = chosen === undefined ? now : open.find((one) => one.id === chosen);
  const nowhere = chosen === null || (chosen === undefined && !now);
  return (
    <>
      <fieldset className="grid w-full grid-cols-[minmax(0,1fr)] gap-2">
        <legend className="mb-2 font-semibold">Where does this task belong?</legend>
        <Choices>
          {open.map((one) => (
            <Choice key={one.id} group={`initiative of ${task.id}`} checked={one === to} disabled={change.busy} onChoose={() => choose(one.id)} title={<Inert text={one.name} />}><Inert text={one.goal} /></Choice>
          ))}
          <Choice group={`initiative of ${task.id}`} checked={nowhere} disabled={change.busy} onChoose={() => choose(null)} title="No initiative" />
        </Choices>
      </fieldset>
      <Confirm key={to?.id ?? ""} change={change} task={task} now={now} to={to} off={!to && !nowhere ? "Choose where it belongs." : to === now ? (now ? "It is there already." : "It is in no initiative.") : undefined} />
    </>
  );
}

function Confirm({ change, task, now, to, off }: { change: Change; task: Task; now: InitiativeSummary | undefined; to: InitiativeSummary | undefined; off: string | undefined }) {
  const shown = useShown({ was: named(now), to: named(to) }, {
    // Once it is where the owner wants it, nothing is left to read.
    was: (_, is) => (is?.id === to?.id ? undefined : "the initiative it belongs to"), to: "the initiative you chose",
  });
  return (
    <Act change={change} shown={shown} off={off} onAct={({ was, to }) =>
      void change.send<Task, MoveTask>(paths.task(task.id) + "/initiative", { ...(was && { was: was.id }), ...(to && { initiativeId: to.id }) }, {
        say: "Moved. Its work goes on as before.", shows: paths.read.task(task.id),
      })}>{to || !now ? "Move it there" : "Take it out"}</Act>
  );
}
