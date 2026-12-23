import * as paths from "../api/paths.ts";
import type { CheckCommand, OlderChecks as Older, Project, RenewChecks, Task } from "../api/types.ts";
import { Act } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange, useHost } from "../ui/use.ts";
import { CommandLine } from "./ProjectSettings.tsx";

/** The checks of a task that keeps older ones than its project has now. */
export const olderOf = (task: Task, project: Project | undefined): Older | undefined => project?.olderChecks?.find((o) => o.taskId === task.id);

/** That a task keeps the checks from its first approval, and the tap that takes the project's present ones. `focus` gets the focus after it. */
export function OlderChecks({ task, project, focus }: { task: Task; project: Project | undefined; focus: string }) {
  const older = olderOf(task, project);
  return older && project && <Renew older={older} project={project} focus={focus} />;
}

function Renew({ older, project, focus }: { older: Older; project: Project; focus: string }) {
  const host = useHost();
  const present = project.checks;
  const change = useChange();
  const shown = useShown({ checks: present, was: older.checks }, { checks: "the checks of the project", was: "the checks of this task" });
  return (
    <div role="group" aria-label="Older checks" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2.5 border-y border-border py-3">
      <p><b>This task keeps its checks from its first approval.</b> The project has other ones now.</p>
      <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-2.5 sm:grid-cols-2">
        <List title="Of this task" checks={older.checks} />
        <List title="Of the project now" checks={present} />
      </div>
      <p className="text-sm text-muted-foreground">With the new ones, they run on the newest save of each phase that you have not accepted.</p>
      <Act change={change} shown={shown} onAct={(was) =>
        void change.send<Task, RenewChecks>(paths.task(older.taskId) + "/checks", was, {
          say: "This task has the checks of the project now", shows: paths.read.task(older.taskId), focus,
          done: () => host.renew(paths.read.projects, (all) => all.map(({ olderChecks, ...p }) => {
            const left = p.id === project.id ? olderChecks?.filter((o) => o.taskId !== older.taskId) : olderChecks;
            return { ...p, ...(left?.length && { olderChecks: left }) };
          })),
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
