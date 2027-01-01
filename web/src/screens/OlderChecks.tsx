import { useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import type { CheckCommand, OlderChecks as Older, Project, RenewChecks, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Act } from "../ui/parts.tsx";
import { stepIn, wholeOf } from "../ui/changes.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useHandsOver, useHost, useLook } from "../ui/use.ts";
import { olderOf } from "./facts.ts";
import { ChecksAccept } from "./ChecksAccept.tsx";
import { CommandLine } from "./ProjectSettings.tsx";
import type { TaskView } from "./Task.tsx";

/** The checks that count for a task. */
const countsFor = (task: Task, project: Project): CheckCommand[] => olderOf(task, project)?.checks ?? project.checks;

/**
 * What a decision rests on beside the checks themselves. It is absent while the project still loads.
 * If the project cannot be read, the owner may decide all the same, and `Unread` says what is missing.
 */
export const commandsOf = ({ task, project, projectUnread }: Pick<TaskView, "task" | "project" | "projectUnread">) =>
  (project || projectUnread ? { commands: project && countsFor(task, project), present: project?.checks } : undefined);

/** Without its project a task can be decided about, but nothing of it can be let go on later. */
export function Unread() {
  const host = useHost();
  const asks = useLook(paths.read.projects) === "asking";
  const box = useRef<HTMLDivElement>(null);
  useHandsOver(box, "title");
  return (
    <div ref={box} className="note grid justify-items-start gap-2">
      <p>Orchard could not load the project, so this page cannot say whether it has other checks now, and nothing can go on by itself after your tap.</p>
      <Button variant="outline" aria-disabled={asks} onClick={() => { if (!asks) void host.again(paths.read.projects); }}>{asks ? "Loading…" : "Load it again"}</Button>
    </div>
  );
}

interface Taking {
  /** Gets the focus once the task has the new ones. */
  focus: string;
  /** The owner's tap here gave the task exactly these. */
  taken?: (checks: CheckCommand[]) => void;
}

/** That a task keeps the checks from its first approval, and the tap that takes the project's present ones. */
export function OlderChecks({ task, project, ...taking }: Taking & { task: Task; project: Project | undefined }) {
  const older = olderOf(task, project);
  return older && project && <Renew task={task} older={older} project={project} {...taking} />;
}

function Renew({ task, older, project, focus, taken }: Taking & { task: Task; older: Older; project: Project }) {
  const host = useHost();
  const present = project.checks;
  const change = useChange();
  const [choice, choose] = useState<{ number: number; on: boolean }>();
  const approval = present.length && task.checksChoice !== undefined && task.startsItself?.holds ? task.startsItself.number : undefined;
  const whole = wholeOf(task);
  const steps = approval === undefined ? [] : whole.phaseDetails.filter((step) => step.status !== "done" && step.status !== "left_out")
    .map((step) => ({ name: stepIn(whole, step), byChecks: !!whole.checksUnder?.includes(whole.changes ? step.id : step.name), byLead: false }));
  const on = choice && choice.number === approval ? choice.on : task.checksChoice ?? false;
  const set = (next: boolean) => { if (approval !== undefined) choose({ number: approval, on: next }); };
  const shown = useShown({ checks: present, was: older.checks, approval, steps }, { steps: "who accepts each step", approval: "what you let start by itself", checks: "the checks of the project", was: "the checks of this task" });
  return (
    <div role="group" aria-label="Older checks" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2.5 border-y border-border py-3">
      <p><b>This task keeps its checks from its first approval.</b> The project has other ones now.</p>
      <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-2.5 sm:grid-cols-2">
        <List title="Of this task" checks={older.checks} />
        <List title="Of the project now" checks={present} />
      </div>
      <p className="text-sm text-muted-foreground">With the new ones, they run on the newest save of each phase that you have not accepted.</p>
      <ChecksAccept on={on} set={set} steps={steps} busy={change.busy} />
      <Act change={change} shown={shown} onAct={(was) =>
        void change.send<Task, RenewChecks>(paths.task(older.taskId) + "/checks", { checks: was.checks, was: was.was, ...(on && was.approval !== undefined && { acceptUnder: was.approval }) }, {
          say: "This task has the checks of the project now", shows: paths.read.task(older.taskId), focus,
          done: () => {
            taken?.(was.checks);
            host.renew(paths.read.projects, (all) => all.map(({ olderChecks, ...p }) => {
              const left = p.id === project.id ? olderChecks?.filter((o) => o.taskId !== older.taskId) : olderChecks;
              return { ...p, ...(left?.length && { olderChecks: left }) };
            }));
          },
        })}>Use the new checks for this task</Act>
    </div>
  );
}

function List({ title, checks }: { title: string; checks: CheckCommand[] }) {
  return (
    <div className="min-w-0">
      <p className="text-sm text-muted-foreground">{title}</p>
      {checks.length ? <ul className="grid list-none gap-1">{checks.map((c) => <li key={c.name}><CommandLine check={c} /></li>)}</ul> : <p>None</p>}
    </div>
  );
}
