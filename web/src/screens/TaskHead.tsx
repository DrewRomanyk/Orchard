import * as paths from "../api/paths.ts";
import type { Account, Phase, Project, Run, Task } from "../api/types.ts";
import { Sign } from "../frame/Glyph.tsx";
import { needing, phaseColor, phaseWordColor, statesOf } from "../frame/state.ts";
import { Inert } from "../text/Text.tsx";
import { Title } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { accountName, isStopping, phaseWord } from "../ui/words.ts";
import { FromThread } from "./HandOver.tsx";
import { nextOf } from "./Next.tsx";
import { AtNow } from "./OutOfSight.tsx";
import { PriorityMenu } from "./Priority.tsx";

/** What the inbox says about this task. Nothing until it is here, because only it knows whether something needs the owner. */
function useAbout(task: Task) {
  return useRead(paths.read.inbox).value?.items.filter((item) => item.taskId === task.id);
}

const ABOVE = "inline-flex min-h-8 items-center text-muted-foreground no-underline hover:underline touch:min-h-touch";

/** Where a task belongs, what it is at, who worked on it last, and what it is about. */
export function Head({ task, project, accounts }: { task: Task; project: Project | undefined; accounts: Account[] | undefined }) {
  const about = useAbout(task);
  const group = useRead(task.initiativeId === undefined ? undefined : paths.read.initiatives).value?.find((one) => one.id === task.initiativeId);
  const state = about && statesOf([task], about).get(task.id);
  // Nobody works on a phase before its first worker starts, also if it waits or starts by itself.
  const next = nextOf(task);
  const by = next && !next.run ? undefined : task.phaseDetails.flatMap(({ run }) => run ?? []).reduce<Run | undefined>((last, run) => (last && last.startedAt > run.startedAt ? last : run), undefined);
  return (
    <header className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-1.5 font-sans text-base">
      <div className="-my-1.5 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
        <a href={href(["projects", task.projectId])} className={ABOVE}>{project ? <Inert text={project.name} /> : "Project"}</a>
        {task.initiativeId !== undefined && <><span aria-hidden="true">/</span><a href={href(["initiatives", task.initiativeId])} className={ABOVE}>{group ? <Inert text={group.name} /> : "Initiative"}</a></>}
      </div>
      {/* The line keeps its place while the inbox loads, so that nothing jumps. */}
      <p className="flex min-h-5 flex-wrap items-start gap-x-2 leading-5">
        {state && (
          <Sign state={state}><AtNow task={task} state={state} about={about} /></Sign>
        )}
        {state && by && <span className="text-muted-foreground"><Inert text={accountName(accounts, by.accountId)} /></span>}
      </p>
      <div className="flex w-full items-start gap-2">
        <Title name={task.title} className="mr-auto font-sans text-xl font-bold tracking-normal"><Inert text={task.title} /></Title>
        <PriorityMenu of="task" id={task.id} priority={task.priority} above={task.initiativeId === undefined ? "project" : "initiative"} />
      </div>
      <p className="max-w-[66ch] text-muted-foreground"><Inert text={task.outcome} /></p>
      {task.draftedBy !== undefined && <p className="max-w-[66ch] text-muted-foreground">First written by <Inert text={task.draftedBy} />, a connected tool. The brief of each worker says so too.</p>}
      {task.cameFrom && <p className="max-w-[66ch] text-muted-foreground">From the thread <FromThread from={task.cameFrom} /></p>}
    </header>
  );
}

function wordOf(phase: Phase, task: Task): string {
  if (phase.status === "stopped" && phase.run && isStopping(phase.run)) return "Told to stop";
  if (phase.status === "result" && phase.result?.offer?.with === "lead") return "With the Lead";
  if (phase.status !== "asks") return phaseWord[phase.status];
  const open = task.requests.filter((r) => r.phaseId === phase.id && r.state === "open");
  return open.length && open.every((r) => r.with === "lead") ? "Asking the Lead" : "Asks you";
}

/** The phases of the task's own workflow, as many as it has. What the chosen one is about stands below them. */
export function Phases({ task, chosen, choose }: { task: Task; chosen: string | undefined; choose: (id: string) => void }) {
  const needs = needing(useAbout(task) ?? []);
  return (
    <>
      <h2 className="sr-only">Phases</h2>
      <ol className="grid list-none grid-cols-[repeat(auto-fit,minmax(min(100%,4.75rem),1fr))] gap-1 font-sans">
        {task.phaseDetails.map((phase) => (
          <li key={phase.id} className="grid">
            <button type="button" id={`phase-${phase.id}`} aria-expanded={phase.id === chosen} aria-controls={phase.id === chosen ? "phase" : undefined} onClick={() => choose(phase.id)}
              className="group flex min-w-0 cursor-pointer flex-col items-stretch rounded-b-md text-left hover:bg-hover focus-visible:outline-offset-1 aria-expanded:bg-muted touch:min-h-touch">
              <span className={`h-1 forced-color-adjust-none ${phaseColor(phase, needs)}`} />
              <span className="px-1.5 pt-1 pb-1.5">
                <span className="block text-base text-muted-foreground group-aria-expanded:font-semibold group-aria-expanded:text-foreground"><Inert text={phase.name} /></span>
                <span className={`block text-xs ${phaseWordColor(phase, needs)}`}>{wordOf(phase, task)}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}
