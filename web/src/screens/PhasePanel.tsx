import * as paths from "../api/paths.ts";
import { PanelTitle } from "../frame/SidePanel.tsx";
import { Inert } from "../text/Text.tsx";
import { Wait } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { useAccounts } from "./Limit.tsx";
import { Body, type TaskView } from "./Task.tsx";

/** What one phase of a task asks of the owner, beside the list it was opened from. `of` is "t12.p34", and with a question "t12.p34.q56". */
export function PhasePanel({ of }: { of: string }) {
  const [taskId = "", phaseId, question = null] = of.split(".");
  const loaded = useRead(paths.read.task(taskId));
  const { value: projects, refusal } = useRead(paths.read.projects);
  const accounts = useAccounts().value;
  return (
    <Wait of={loaded} what="the task">
      {(task) => {
        const phase = task.phaseDetails.find(({ id }) => id === phaseId);
        const at = (more = {}) => href(["tasks", taskId], { phase: phaseId, ...more });
        const view: TaskView = {
          task, project: projects?.find(({ id }) => id === task.projectId), projectUnread: refusal !== undefined && !projects, accounts, beside: true,
          show: (what, more) => go(at({ show: what, ...more })), open: (next) => go(at({ phase: next.id })),
        };
        return (
          <>
            <PanelTitle name={task.title}><Inert text={task.title} /></PanelTitle>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5 px-4 pt-3 pb-6">
              {/* On a phone the title above is that of the page, and the headings below begin with the third level. */}
              <h2 className="sr-only">Your decision</h2>
              <p className="text-sm"><a className="text-primary" href={at({ question: question ?? undefined })}>Open the whole task</a></p>
              {phase ? <Body key={phase.id} phase={phase} view={view} question={question} correct={false} /> : <p>This step is not here any more.</p>}
            </div>
          </>
        );
      }}
    </Wait>
  );
}
