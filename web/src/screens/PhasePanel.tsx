import { Fragment } from "react";
import * as paths from "../api/paths.ts";
import type { Project } from "../api/types.ts";
import { Outside } from "../components/icons.tsx";
import { DockBeside, DockPlace } from "../frame/Bar.tsx";
import { PanelTitle } from "../frame/SidePanel.tsx";
import { ofStep, wholeOf, type OneChange } from "../ui/changes.ts";
import { Wait } from "../ui/parts.tsx";
import { Inert } from "../text/Text.tsx";
import { isReviewer } from "../ui/phases.ts";
import { ProjectName } from "../ui/project.tsx";
import { go, href } from "../ui/route.ts";
import { focusOn, useRead } from "../ui/use.ts";
import { hasBar, PhaseBody, TalkAboutResult, useNamed } from "./Asked.tsx";
import { useAccounts } from "./Limit.tsx";
import { Questions } from "./Question.tsx";
import { Result } from "./Result.tsx";
import { useNoneOver } from "./said.ts";
import { ToMade } from "./Shown.tsx";
import type { TaskView } from "./Task.tsx";
import { Head } from "./TaskHead.tsx";
import { Tried } from "./Tries.tsx";

/** What one phase of a task asks of the owner, beside the list it was opened from. `of` is "t12.p34", and with a question "t12.p34.q56". */
export function PhasePanel({ of }: { of: string }) {
  const [taskId = "", phase, question] = of.split(".");
  const loaded = useRead(paths.read.task(taskId));
  const { value: projects, refusal } = useRead(paths.read.projects);
  return (
    <DockBeside>
      <Wait of={loaded} what="the task">
        {(task) => <Beside task={ofStep(task, phase)} project={projects?.find(({ id }) => id === task.projectId)} projectUnread={refusal !== undefined && !projects} named={{ phase, question }} />}
      </Wait>
    </DockBeside>
  );
}

function Beside({ task, project, projectUnread, named }: { task: OneChange; project: Project | undefined; projectUnread: boolean; named: { phase: string | undefined; question: string | undefined } }) {
  const accounts = useAccounts().value;
  const phase = task.phaseDetails.find(({ id }) => id === named.phase);
  const question = useNamed(task, named.question, false);
  useNoneOver(task);
  const address = (more = {}) => href(["tasks", task.id], { ...named, ...more });
  const view: TaskView = {
    task, project, projectUnread, accounts, beside: true,
    design: ({ at, rev, read } = {}) => go(address({ show: at ?? "design", question: undefined, rev, read })),
    // Whatever was decided, the list stays, and the panel says what came of it.
    open: () => focusOn("title-beside"),
  };
  const result = phase?.result && <Fragment key={phase.id}><Tried phase={phase} view={view} /><TalkAboutResult result={phase.result} view={view} /><Result result={phase.result} phase={phase} view={view} /></Fragment>;
  return (
    <div className="@container flex min-h-full flex-col [--gutter:1rem]">
      <PanelTitle name={task.title} end={<a href={address()} aria-label="Open task" title="Open task" className="-my-2 grid size-8 shrink-0 place-items-center rounded-md text-foreground hover:bg-hover touch:size-touch"><Outside className="size-4" /></a>}>{project ? <ProjectName of={project} /> : "Your decision"}</PanelTitle>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 px-(--gutter) pt-4 pb-10">
        <Head beside task={wholeOf(task)} accounts={accounts} />
        {task.change && <p className="text-muted-foreground">This is about “<Inert text={task.change.title} />”.</p>}
        {!phase ? <p>This step is not here any more.</p> : (
          <>
            {question && <Questions key={question.request.id} request={question.request} phase={question.phase} view={view} focus correcting={question.correcting} correct={question.correct} />}
            {!hasBar(question, task) && <PhaseBody key={phase.id} phase={phase} view={view} except={question?.request} result={result} />}
            {phase.status === "done" && result}
            {phase.run && !isReviewer(task, phase) && <p><ToMade what="talk" phase={phase} beside className="font-semibold text-primary">See its thread</ToMade></p>}
          </>
        )}
      </div>
      <DockPlace />
    </div>
  );
}
