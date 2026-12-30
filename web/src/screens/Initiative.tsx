import { useMemo, useState, type ReactNode } from "react";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Complete, Id, Initiative, InitiativeState, OpenInitiative, SeenTask, TaskSummary, WarnedTask } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Tick } from "../components/choice.tsx";
import { DropdownMenuItem, DropdownMenuLink } from "../components/dropdown-menu.tsx";
import { Check, Gear } from "../components/icons.tsx";
import { BarEnd } from "../frame/Bar.tsx";
import { Sign } from "../frame/Glyph.tsx";
import { useWork, type Work } from "../frame/Sidebar.tsx";
import { leadIs, type State } from "../frame/state.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, Title, WaitPage, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useConfirmed, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useRead } from "../ui/use.ts";
import { count, dayOf, initiativeWord, withoutOf } from "../ui/words.ts";
import { AskLead, LeadButton } from "./Ask.tsx";
import { PriorityMenu } from "./Priority.tsx";
import { RestingRules } from "./RulesRest.tsx";
import { Page, WorkView } from "./WorkView.tsx";

const SIGN: Record<Exclude<InitiativeState, "asks">, State> = {
  empty: "waiting", under_way: "working", open_again: "waiting", completing: "working", completed: "done",
};
/** `asks` is whether the inbox says that it asks. In a paused project it does not. */
export const initiativeSign = (state: InitiativeState, asks: boolean): State | "complete" => (asks ? "complete" : state === "asks" ? "waiting" : SIGN[state]);

export function InitiativePage({ id }: { id: string }) {
  const initiative = useRead(paths.read.initiative(id));
  const known = useWork();
  const work = known.all;
  // Its tasks have names only in the list of all tasks, and nobody should decide about a number. What each is at rests on the inbox too.
  return (
    <WaitPage of={useMemo(() => together({ initiative, work }), [initiative, work])} name="initiative">
      {({ initiative, work: { tasks, inbox } }) => (
        <Whole initiative={initiative} tasks={initiative.tasks.flatMap((one) => tasks.find((task) => task.id === one) ?? [])} all={tasks} work={known} asks={inbox.asks.includes(id)} />
      )}
    </WaitPage>
  );
}

function Whole({ initiative, tasks, all, work, asks }: { initiative: Initiative; tasks: TaskSummary[]; all: TaskSummary[]; work: Work; asks: boolean }) {
  const { state, name, goal, reachedWhen, wantedBy, running, warning } = initiative;
  const over = state === "completing" || state === "completed";
  // Opened again, it can hold workers of its own. Those of dropped tasks still have to stop.
  const stopping = state === "completing" ? running : running.filter(({ phaseId }) => tasks.some((t) => t.stage === "dropped" && t.phases.some((p) => p.id === phaseId)));
  const [asked, ask] = useState(false);
  const project = work.projects?.find(({ id }) => id === initiative.projectId);
  const done = tasks.filter(({ stage }) => stage === "done").length;
  const kept = tasks.filter(({ stage }) => stage !== "dropped").length;
  const ends = !over && (state === "asks" || asked);
  return (
    <Page>
      <Title name={name} className="sr-only"><Inert text={name} /></Title>
      <BarEnd>
        <PriorityMenu of="initiative" id={initiative.id} priority={initiative.priority} above="project"
          last={!over && state !== "asks" && <DropdownMenuItem onClick={() => { ask(true); focusOn("complete"); }}><Check />Complete it</DropdownMenuItem>}>
          {!over && <DropdownMenuLink href={href(["initiatives", initiative.id, "change"])}><Gear />Change it</DropdownMenuLink>}
        </PriorityMenu>
        <LeadButton project={initiative.projectId} is={leadIs(work, initiative.projectId)} />
      </BarEnd>
      <div className="grid max-w-(--col-reading) gap-1">
        {goal && <p><span className="sr-only">About: </span><Inert text={goal} /></p>}
        {reachedWhen && <p className="text-sm text-muted-foreground">Reached when: <Inert text={reachedWhen} /></p>}
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground"><Sign state={initiativeSign(state, asks)}>{initiativeWord(initiative)}{kept > 0 && !over && `, ${done} of ${count(kept, "task")} done`}</Sign>{wantedBy !== undefined && <span>Wanted by {dayOf(wantedBy)}</span>}</p>
      </div>
      {over && <Over initiative={initiative} />}
      {initiative.rulesRest.length > 0 && (
        <section className={cardVariants({ tone: "needs" })} aria-label="Your rules ask first"><RestingRules rests={initiative.rulesRest} path={paths.initiative(initiative.id)} focus="main" names /></section>
      )}
      {ends && (
        <section className={cardVariants({ tone: asks ? "needs" : "calm" })} aria-labelledby="complete">
          <h2 id="complete" tabIndex={-1} className="text-lg font-semibold">{state === "asks" ? "Is this initiative complete?" : "Complete this initiative?"}</h2>
          <p>{state === "asks" ? "Nothing in it is open any more. Compare what it delivered with what you wanted."
            : warning.open.length ? "Not all of it is done. Completing it now drops the rest. You can open it again, and take up each task again."
            : tasks.length === 0 ? "It has no tasks yet. You can open it again."
            : "Nothing in it is open. You can open it again."}</p>
          {(state === "asks" || state === "open_again") && <Delivered tasks={tasks} />}
          <CompleteIt initiative={initiative} all={all} cancel={state === "asks" ? undefined : () => { ask(false); focusOn("more"); }} />
        </section>
      )}
      {stopping.length > 0 && (
        <div role="status">
          <p>{stopping.length === 1 ? "This worker is" : "These workers are"} still being stopped:</p>
          <ul className="pl-4.5">{stopping.map(({ phaseId }) => {
            const task = all.find((one) => one.phases.some((p) => p.id === phaseId));
            return <li key={phaseId}>{task ? <><Inert text={task.phases.find((p) => p.id === phaseId)!.name} /> of <a className="text-primary" href={href(["tasks", task.id], { phase: phaseId })}><Inert text={task.title} /></a></> : "Its task is not here any more"}</li>;
          })}</ul>
        </div>
      )}
      <WorkView work={work} of={{ project: initiative.projectId, initiative: initiative.id }} />
      {project && <AskLead project={project} />}
    </Page>
  );
}

function Delivered({ tasks }: { tasks: TaskSummary[] }) {
  const [done, dropped] = [tasks.filter((t) => t.stage === "done"), tasks.filter((t) => t.stage === "dropped")];
  const names = (all: TaskSummary[]) => <ul className="grid list-none gap-1">{all.map((t) => <li key={t.id}><a className="text-primary" href={href(["tasks", t.id])}><Inert text={t.title} /></a><Inert text={withoutOf(t.phases)} /></li>)}</ul>;
  return <Facts rows={[["Done", done.length ? names(done) : "Nothing."], ...(dropped.length ? [["Dropped", names(dropped)] as [string, ReactNode]] : [])]} />;
}

const seen = (tasks: WarnedTask[]): SeenTask[] => tasks.map(({ taskId, state }) => ({ taskId, state }));
/** Also which phases of an accepted one the owner went on without. */
function Says({ tasks, all }: { tasks: WarnedTask[]; all: TaskSummary[] }) {
  const without = (id: Id) => withoutOf(all.find((task) => task.id === id)?.phases ?? []);
  return <ul className="grid gap-1 pl-4.5">{tasks.map((t) => <li key={t.taskId}><Inert text={t.says} />{without(t.taskId) && <> You accepted it<Inert text={without(t.taskId)} />.</>}</li>)}</ul>;
}

/** Completes it with exactly what is on screen. Open work is dropped, so it is named and confirmed first. */
function CompleteIt({ initiative, all, cancel }: { initiative: Initiative; all: TaskSummary[]; cancel?: (() => void) | undefined }) {
  const { id, version, state, warning } = initiative;
  const change = useChange();
  const title = (one: Id) => all.find((task) => task.id === one)?.title ?? "A task that is not here any more";
  const working = all.filter((task) => warning.open.some((t) => t.taskId === task.id) && task.phases.some((p) => p.status === "working"));
  const shown = useShown({ version, ...warning }, {
    version: "its name or its goal", results: "what you accepted", open: "the work that is still open", unchecked: "what Orchard could not check", waitedForBy: "the tasks that wait for these",
  });
  const [confirmed, confirm] = useConfirmed(shown);
  const open = warning.open.length;
  const accepted = all.filter((task) => task.stage === "on_its_way" && warning.open.some((t) => t.taskId === task.id)).length;
  const still = [
    ...(open > accepted ? [`${open - accepted === 1 ? "one task is" : `${open - accepted} tasks are`} still open`] : []),
    ...(accepted ? [`${accepted === 1 ? "one task is" : `${accepted} tasks are`} accepted and not finished yet`] : []),
  ].join(", and ");
  return (
    <>
      {open > 0 && <div className="note"><p><b>{still[0]?.toUpperCase()}{still.slice(1)}:</b></p><Says tasks={warning.open} all={all} /></div>}
      {working.length > 0 && <div className="note"><p><b>This stops the work at:</b></p><ul className="pl-4.5">{working.map((t) => <li key={t.id}><Inert text={t.title} /></li>)}</ul></div>}
      {warning.waitedForBy.length > 0 && <div className="note"><p><b>Elsewhere, these would wait in vain:</b></p><ul className="pl-4.5">{warning.waitedForBy.map((one) => <li key={one}><Inert text={title(one)} /></li>)}</ul></div>}
      {warning.unchecked.length > 0 && <div className="note"><p><b>Orchard cannot check this now:</b></p><Says tasks={warning.unchecked} all={all} /></div>}
      {open > 0 && <Tick checked={confirmed} disabled={shown.changed.length > 0} onTick={confirm}>Drop {open === 1 ? "this task" : `these ${open} tasks`}</Tick>}
      <div className="flex flex-wrap items-start justify-end gap-2">
        {cancel && <Button variant="ghost" onClick={cancel}>Not now</Button>}
        <Act look={open ? "stop" : state === "asks" ? "go" : "plain"} change={change} shown={shown} off={open > 0 && !confirmed && "First confirm that the open work is dropped."} onAct={(was) =>
          void change.send<Initiative, Complete>(paths.initiative(id) + "/complete", {
            version: was.version, results: was.results, open: seen(was.open), unchecked: seen(was.unchecked), waitedForBy: was.waitedForBy,
          }, { say: "The initiative is complete", shows: paths.read.initiative(id), focus: "over" })}>
          {open ? `Complete it and drop ${count(open, "task")}` : "Complete it"}
        </Act>
      </div>
      {!open && <p className="text-sm text-muted-foreground">You can open it again at any time.</p>}
    </>
  );
}

function Over({ initiative: { id, version, state, confirmedAt } }: { initiative: Initiative }) {
  const change = useChange();
  const shown = useShown({ version }, { version: "the initiative" });
  return (
    <section className={cardVariants()} aria-labelledby="over">
      <h2 id="over" tabIndex={-1} className="text-lg font-semibold">{state === "completing" ? "This initiative is being completed" : "This initiative is complete"}</h2>
      {confirmedAt !== undefined && <p>Completed by you, <When at={confirmedAt} />. To take up or reopen one of its tasks opens it again too.</p>}
      <Act change={change} shown={shown} onAct={(was) =>
        void change.send<Initiative, OpenInitiative>(paths.initiative(id) + "/reopen", was, {
          say: "Open again. Nothing has started.", shows: paths.read.initiative(id), focus: "main",
        })}>Open it again</Act>
    </section>
  );
}
