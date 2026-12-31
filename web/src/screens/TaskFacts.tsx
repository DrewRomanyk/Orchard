import { Commit } from "../ui/comparison.tsx";
import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Phase, Project, Run, Task } from "../api/types.ts";
import { Outside } from "../components/icons.tsx";
import { PanelTitle } from "../frame/SidePanel.tsx";
import { Inert } from "../text/Text.tsx";
import { Facts, More, Quote, WaitPage, When } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { href, usePlace } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { calledOf, nameOf } from "../ui/design.ts";
import { placeIn } from "../ui/way.ts";
import { accountName, afterInterrupt, count, list, modelWord, runWord, short, steeredSays } from "../ui/words.ts";
import { InWords } from "./Asks.tsx";
import { leftOut } from "./facts.ts";
import { FromThread } from "./HandOver.tsx";
import { useAccounts } from "./Limit.tsx";
import { MayStillDraft } from "./OpensDraft.tsx";
import { Paid } from "./Paid.tsx";
import { RowLink } from "./RowLink.tsx";
import { OWN_LOGINS } from "./Shown.tsx";
import type { TaskView } from "./Task.tsx";
import { OthersWait, useOthers, WaitList } from "./Waits.tsx";

type Row = [string, ReactNode];
const row = (there: unknown, name: string, value: () => ReactNode): Row[] => (there === undefined || there === false ? [] : [[name, value()]]);

/** What one looks up now and then, at the right beside the task. */
export function TaskPanel({ id }: { id: string }) {
  const loaded = useRead(paths.read.task(id));
  const projects = useRead(paths.read.projects).value;
  const accounts = useAccounts().value;
  // From a chip it opens beside any page, and then it says which one it is.
  const { path } = usePlace();
  const here = path[0] === "tasks" ? path[1] : undefined, title = loaded.value?.title;
  return (
    <>
      {here === id ? <PanelTitle name="This task">This task</PanelTitle>
        : <PanelTitle name={title ?? "Task"} end={<a href={href(["tasks", id])} aria-label="Open the task" title="Open the task" className="-my-2 grid size-8 shrink-0 place-items-center rounded-md text-foreground hover:bg-hover touch:size-touch"><Outside className="size-4" /></a>}>{title === undefined ? "Task" : <Inert text={title} />}</PanelTitle>}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 px-5 pt-5 pb-10">
        <WaitPage of={loaded} name="task">{(task) => <About task={task} project={projects?.find((one) => one.id === task.projectId)} accounts={accounts} />}</WaitPage>
      </div>
    </>
  );
}

function About({ task, project, accounts }: { task: Task; project: Project | undefined; accounts: Account[] | undefined }) {
  const initiative = useRead(task.initiativeId === undefined ? undefined : paths.read.initiative(task.initiativeId)).value;
  const others = useOthers(task.plan.waits.length > 0);
  const { phase } = placeIn(task, project, new URLSearchParams());
  // The one of this phase stands in its details below.
  const run = phase?.run ? undefined : task.phaseDetails.findLast((one) => one.run)?.run;
  const holds = task.plan.waits.filter(({ says }) => says !== undefined);
  return (
    <>
      <p><Inert text={task.outcome} /></p>
      <Facts rows={[
        ...row(run, "Agent", () => <Agent run={run!} accounts={accounts} />),
        ...row(project, "Project", () => <RowLink of={project} href={href(["projects", project!.id])}><ProjectName of={project!} /></RowLink>),
        ...row(initiative, "Initiative", () => <RowLink of={initiative} href={href(["initiatives", initiative!.id])}><Inert text={initiative!.name} /></RowLink>),
        ["Waits for", task.plan.waits.length === 0 ? "Nothing" : holds.length === 0 ? <WaitList task={task} /> : <ul className="list-none">{[...new Set(holds.map(({ on }) => on))].map((on) => {
          const other = others?.find((one) => one.id === on);
          return <li key={on}><RowLink of={other} href={href(["tasks", on])}><Inert text={other?.title ?? "Another task"} /></RowLink></li>;
        })}</ul>],
        ...row(task.waitedForBy.length > 0, "Waiting for it", () => <OthersWait task={task} />),
        ["Workflow", <Inert text={list([...new Set(task.phaseDetails.map((one) => one.name))])} />],
        ...row(task.plan.flag, "Flag", () => <code><Inert text={task.plan.flag!} /></code>),
        ...row(task.cameFrom, "Thread", () => <FromThread from={task.cameFrom!} />),
        ...row(task.draftedBy, "First written by", () => <><Inert text={task.draftedBy!} />, a connected tool</>),
      ]} />
      {task.drafts && <MayStillDraft task={task} of={task.drafts} />}
      {phase && <Details phase={phase} view={{ task, project, accounts }} open />}
    </>
  );
}

function Agent({ run, accounts }: { run: Run; accounts: Account[] | undefined }) {
  const account = accounts?.find((one) => one.id === run.accountId);
  return <><Inert text={accountName(accounts, run.accountId)} />{modelWord(run) && <>. <Inert text={modelWord(run)!} /></>}{(account?.billed === "by_use" || account?.billed === "unknown") && <Paid account={account} />}</>;
}

/** Everything behind the work of a phase that decides nothing by itself. It is closed, and says what is in it. */
export function Details({ phase, view: { task, project, accounts }, open = false }: { phase: Phase; view: Pick<TaskView, "task" | "project" | "accounts">; open?: boolean }) {
  const { run, result, save, baseCommit, branch } = phase;
  const yes = phase.designs ? task.designing?.accepted : task.design.publication;
  const commit = result?.commit ?? save?.commit;
  const body = () => (
    <>
      <Facts rows={[
        ...row(commit, "Commit", () => <Commit task={task} phase={phase} commit={commit!} />),
        ...row(branch, "Branch", () => <><code><Inert text={branch!} /></code>{result && !result.decision && !task.review && !phase.readOnly && ". It comes into your repository once you accept the result"}</>),
        ...row(baseCommit, "Started from", () => <><code>{short(baseCommit!)}</code>{phase.baseMoved ? <>. {project ? <code><Inert text={project.base} /></code> : "The base branch"} has newer commits since. This work does not include them.</> : ", still the newest"}</>),
        ...row(save, "Last save", () => <><Quote text={save!.note} />, <Commit task={task} phase={phase} commit={save!.commit} />, <When at={save!.at} /></>),
        ...row(result, "Made", () => <When at={result!.at} />),
        [task.designing && !phase.designs ? "Design" : "Brief", yes ? <>{nameOf(task, result?.revision ?? run?.revision ?? yes.revision)}{(result?.publication ?? run?.publication ?? yes.number) !== yes.number && ", an earlier one"}, {phase.designs ? "sent" : "approved"} by you, <When at={yes.at} /></> : phase.designs ? "Nothing sent yet" : "Nothing approved yet"],
        ...row(run, "Agent", () => <Agent run={run!} accounts={accounts} />),
        ...row(run?.asks, "Asked for", () => <InWords asks={run!.asks!} name={accountName(accounts, run!.accountId)} />),
        ...row(run, "Started", () => <When at={run!.startedAt} />),
        ...row(task.leftOut && leftOut(task)!.phases.length > 0, "You skipped", () => <><Inert text={list(leftOut(task)!.phases)} />, <When at={task.leftOut!.at} /></>),
        ["Told to", <><Inert text={phase.purpose} />{phase.readOnly && " It reads and reports. It changes no files."}</>],
        ["Done when", <Inert text={phase.proof} />],
      ]} />
      {result?.steered && result.steered.word !== "yes" && <p className="text-sm text-muted-foreground"><Inert text={steeredSays(result.steered)} /></p>}
      <Runs phase={phase} task={task} accounts={accounts} />
    </>
  );
  return <More title="Details" open={open}>{body}</More>;
}

function Runs({ phase, task, accounts }: { phase: Phase; task: Pick<Task, "design" | "designing">; accounts: Account[] | undefined }) {
  const runs = phase.run ? [phase.run, ...phase.history] : phase.history;
  if (runs.length === 0) return null;
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <h2 className="font-semibold">{count(runs.length, "worker")} so far</h2>
      <ol className="grid list-none gap-2">
        {runs.map((run) => (
          <li key={run.generation}>
            <b>Worker {run.generation}</b> on <Inert text={accountName(accounts, run.accountId)} />, from {calledOf(task, run.revision)}. {runWord(run)}{run.endedAt && <> <When at={run.endedAt} /></>}.
            {modelWord(run) && <> <Inert text={modelWord(run)!} />.</>}
            {run.detail && <> <Inert text={run.detail} /></>}{run.interrupted && <> <Inert text={afterInterrupt(run)!} /></>}
            {run.ownLogins && ` ${OWN_LOGINS}`}
          </li>
        ))}
      </ol>
    </section>
  );
}
