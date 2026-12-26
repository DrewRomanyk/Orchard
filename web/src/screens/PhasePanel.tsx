import * as paths from "../api/paths.ts";
import type { Project, Task } from "../api/types.ts";
import { DockBeside, DockPlace } from "../frame/Bar.tsx";
import { PanelTitle } from "../frame/SidePanel.tsx";
import { Inert } from "../text/Text.tsx";
import { Wait } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { focusOn, useRead } from "../ui/use.ts";
import { placeIn } from "../ui/way.ts";
import { useAccounts } from "./Limit.tsx";
import { Result } from "./Result.tsx";
import { PhaseBody, stepsOf, type TaskView } from "./Task.tsx";
import { Head } from "./TaskHead.tsx";

/** What one phase of a task asks of the owner, beside the list it was opened from. `of` is "t12.p34", and with a question "t12.p34.q56". */
export function PhasePanel({ of }: { of: string }) {
  const [taskId = "", phase, question] = of.split(".");
  const loaded = useRead(paths.read.task(taskId));
  const { value: projects, refusal } = useRead(paths.read.projects);
  return (
    <DockBeside>
      <Wait of={loaded} what="the task">
        {(task) => <Beside task={task} project={projects?.find(({ id }) => id === task.projectId)} projectUnread={refusal !== undefined && !projects} named={{ phase, question }} />}
      </Wait>
    </DockBeside>
  );
}

function Beside({ task, project, projectUnread, named }: { task: Task; project: Project | undefined; projectUnread: boolean; named: { phase: string | undefined; question: string | undefined } }) {
  const accounts = useAccounts().value;
  const phase = task.phaseDetails.find(({ id }) => id === named.phase);
  const address = (more = {}) => href(["tasks", task.id], { ...named, ...more });
  const { at } = placeIn(task, project, new URLSearchParams(address().split("?")[1]));
  const view: TaskView = {
    task, project, projectUnread, accounts, beside: true,
    show: (what, more) => go(address({ show: what, question: undefined, ...more })),
    // Whatever was decided, the list stays, and the panel says what came of it.
    open: () => focusOn("title-beside"),
  };
  return (
    <div className="@container flex min-h-full flex-col [--gutter:1rem]">
      <PanelTitle name={task.title}>{project ? <Inert text={project.name} /> : "Your decision"}</PanelTitle>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 px-(--gutter) pt-4 pb-10">
        <div>
          <Head beside task={task} accounts={accounts} steps={stepsOf(task, project, at)} />
          <p className="text-sm"><a className="text-primary" href={address()}>Open the whole task</a></p>
        </div>
        {!phase ? <p>This step is not here any more.</p>
          : at === "ok" && phase.result ? <Result key={phase.id} result={phase.result} phase={phase} view={view} />
          : <PhaseBody key={phase.id} phase={phase} view={view} log={false} question={named.question ?? null} correct={false} />}
      </div>
      <DockPlace />
    </div>
  );
}
