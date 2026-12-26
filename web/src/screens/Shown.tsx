import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import * as paths from "../api/paths.ts";
import type { Check as Checked, Phase, Project, RunChecks, SeenCheck, StopCheck as Stop, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Check, Close } from "../components/icons.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/tabs.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Output, Quote, Wait, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange, useRead } from "../ui/use.ts";
import { list, isRunning, short } from "../ui/words.ts";
import { DesignView, type Reading } from "./DesignView.tsx";
import { OlderChecks } from "./OlderChecks.tsx";
import { Files } from "./Files.tsx";
import { Log } from "./Log.tsx";
import { CheckLine, checksFor, WaitsFor } from "./Result.tsx";
import type { TaskView } from "./Task.tsx";

export type Show = "design" | "changes" | "checks" | "log";

export const SHOWS: Record<Show, string> = { design: "Design", changes: "Changes", checks: "Checks", log: "Log" };

/**
 * One of the four things to look at, in the page or beside it. Its heading gets the focus when a link opened
 * it. All but the design belong to one phase and start anew with another: how far a log was unfolded says
 * nothing about the log of another phase.
 */
export function Shown({ id, view, phase, show, revision, of, reading }: {
  id: "shown" | "beside"; reading: RefObject<Reading | undefined>; view: TaskView; phase: Phase | undefined; show: Show; revision: number | undefined; of: string | undefined;
}) {
  const dropped = view.task.stage === "dropped";
  return (
    <div className="shown">
      <h2 id={id} tabIndex={-1} className="unseen scroll-mt-16"><Inert text={show === "design" ? "Design" : `${phase?.name ?? "Phase"}: ${SHOWS[show].toLowerCase()}`} /></h2>
      {show === "checks" && !dropped && <div className="mb-4 font-sans text-base empty:hidden"><OlderChecks task={view.task} project={view.project} focus={id} /></div>}
      {show === "design" ? <DesignView task={view.task} project={view.project} projectUnread={view.projectUnread} accounts={view.accounts} revision={revision} show={view.show} open={view.open} heading={id} kept={reading} />
        : !phase?.run ? <p>No worker has started {phase ? <Inert text={phase.name} /> : "this phase"} yet, so there is nothing here.</p>
        : show === "changes" ? <Changes key={phase.id} phase={phase} of={of} show={view.show} reviewed={view.task.review !== undefined} />
        : show === "checks" ? <Checks key={phase.id} phase={phase} project={view.project} dropped={dropped} />
        : <PhaseLog key={phase.id} phase={phase} />}
    </div>
  );
}

/** What stands beside the task on a wide screen, so that the owner can decide with it in sight. It never repeats the tab in the page. */
export function Beside({ show, about, without, choose, close, children }: { show: Show; about: string | undefined; without: Show | undefined; choose: (show: Show) => void; close: () => void; children: ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    top.current?.scrollTo(0, 0);
  }, [show, about]);
  return (
    <aside aria-labelledby="beside" className="font-sans sticky top-(--over,0px) flex h-[calc(100dvh-var(--over,0px))] min-w-0 flex-col border-l border-border bg-popover">
      <Tabs value={show} onValueChange={(next: Show) => choose(next)} className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-end gap-2 border-b border-border pt-2 pr-3 pl-5 font-sans">
          <TabsList aria-label="Beside the task" className="flex-1 border-0">
            {(Object.keys(SHOWS) as Show[]).filter((key) => key !== without).map((key) => <TabsTrigger key={key} value={key}>{SHOWS[key]}</TabsTrigger>)}
          </TabsList>
          <Button variant="ghost" size="icon" aria-label="Close what is beside the task" className="mb-1" onClick={close}><Close /></Button>
        </div>
        <TabsContent key={show} value={show} ref={top} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4 pb-14 focus-visible:-outline-offset-3">{children}</TabsContent>
      </Tabs>
    </aside>
  );
}

const Which = ({ on, choose, children }: { on: boolean; choose: () => void; children: ReactNode }) => (
  <Button variant="outline" aria-pressed={on} className="aria-pressed:bg-accent" onClick={choose}>{on && <Check />}{children}</Button>
);

/** Files of one exact commit or set-aside ref. The answer says itself what it compares, and that is what is shown. */
function Changes({ phase, of, show, reviewed }: { phase: Phase; of: string | undefined; show: TaskView["show"]; reviewed: boolean }) {
  const runs = [phase.run!, ...phase.history].filter((run) => run.setAside);
  const aside = runs.find((run) => run.setAside!.ref === of);
  const newest = phase.save;
  const wanted = of ?? newest?.commit;
  const saved = wanted !== undefined && !aside;
  const changes = useRead(wanted === undefined ? undefined : paths.read.changes(phase.id, wanted));
  return (
    <>
      {runs.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Which changes">
          <Which on={!aside} choose={() => show("changes")}>Saved work</Which>
          {runs.map((run) => <Which key={run.generation} on={run === aside} choose={() => show("changes", { of: run.setAside!.ref })}>Set aside from worker {run.generation}</Which>)}
        </div>
      )}
      {aside && <p className="note">Unfinished edits from after the last save. They may be half done. They are not part of any save, result or check, and the next worker does not get them.</p>}
      {saved && newest && wanted !== newest.commit && (
        <p className="note" role="status">
          This is not the newest save. <button type="button" className="link" onClick={() => show("changes")}>See save {newest.number}</button>
        </p>
      )}
      {wanted === undefined ? <p>Nothing is saved yet.</p> : (
        <Wait of={changes} what="the changes">
          {(answer) => answer.of !== wanted ? <p className="note bad">Orchard answered about another commit, so its files are not shown here.</p> : (
            <>
              <p className="font-sans text-base text-muted-foreground">
                From <code>{short(answer.from)}</code> to {aside ? "the edits set aside" : <code>{short(answer.to)}</code>}
                {saved && wanted === newest?.commit && <>, save {newest.number}: <Quote text={newest.note} /></>}
              </p>
              {answer.files.length ? <Files changes={answer} reviewed={reviewed && !aside} /> : <p>No file changed.</p>}
            </>
          )}
        </Wait>
      )}
    </>
  );
}

const PART = "grid grid-cols-[minmax(0,1fr)] gap-2.5 font-sans text-base";

function Checks({ phase, project, dropped }: { phase: Phase; project: Project | undefined; dropped: boolean }) {
  const commit = phase.save?.commit;
  const checks = commit ? checksFor(commit, phase) : [];
  const busy = checks.some((c) => c.state === "running");
  return (
    <>
      <section className={PART}>
        <h3 id="checks" tabIndex={-1} className="text-lg font-semibold">Checks {commit && <span className="text-base font-normal text-muted-foreground">on <code>{short(commit)}</code></span>}</h3>
        <p className="text-muted-foreground">Orchard ran these itself, on a clean copy of the last save.</p>
        {checks.length === 0 && <p>{commit ? "This task has no checks." : "Nothing is saved yet, so there is nothing to check."}</p>}
        {checks.some((c) => ["running", "waiting"].includes(c.state)) && <Running phase={phase} checks={checks} />}
        {commit && !dropped && <WaitsFor phase={phase} commit={commit} project={project} />}
        {checks.length > 0 && (
          <ul className="list-none divide-y divide-border border-y border-border">
            {checks.map((c) => (
              <li key={c.name} className="py-1.75">
                <CheckLine check={c} />
                {c.output && <Output text={c.output} state={c.state} />}
              </li>
            ))}
          </ul>
        )}
        {commit && checks.length > 0 && !dropped && <RunAgain phase={phase} commit={commit} checks={checks.map(({ name, state, attempt }) => ({ name, state, attempt }))} busy={busy} />}
      </section>
      <section className={`${PART} mt-2 border-t border-border pt-4`}>
        <h3 className="text-lg font-semibold">What the worker says it showed</h3>
        <p className="text-muted-foreground">These are the worker’s own claims. Orchard did not check them.</p>
        {phase.evidence.length === 0 ? <p>{isRunning(phase) ? "No claims yet." : "The worker left no evidence."}</p> : (
          <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-3">
            {phase.evidence.map((e, i) => (
              <li key={i} className={`grid grid-cols-[minmax(0,1fr)] gap-1 border-l-3 pl-3.5 ${e.current ? "border-input" : "border-dashed border-input"}`}>
                <p className="flex flex-wrap gap-x-2 text-sm text-muted-foreground"><b className="font-semibold">{e.current ? "Claim" : "Outdated claim"}</b><span>{e.current ? "For" : e.commit === phase.save?.commit ? "For an earlier result of" : "For the older commit"} <code>{short(e.commit)}</code></span></p>
                <p><Inert text={e.claim} /></p>
                {([["For", e.point], ["How", e.method], ["Seen", e.observed], ["Shown in", e.file && list([e.before, e.file].flatMap((one) => one?.name ?? []))]] as const).map(([name, text]) => text && (
                  <p key={name} className="text-muted-foreground"><b className="font-semibold">{name}:</b> <Inert text={text} /></p>
                ))}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

/**
 * The check that runs, and a way to stop it. It keeps its place from one check to the next, so a tap
 * that comes as one ends never stops the next one unseen. Only the check of this task that runs now
 * has a start: the others wait, or run for another task.
 */
function Running({ phase, checks }: { phase: Phase; checks: Checked[] }) {
  const change = useChange();
  const [stopping, setStopping] = useState<string>();
  const now = checks.find((c) => c.startedAt);
  const facts = now && { name: now.name, commit: now.commit, attempt: now.attempt };
  const shown = useShown(facts && { check: facts }, {
    check: (was, is) => (was.name === is.name ? `${is.name} runs once more` : `${was.name} is not running any more, and ${is.name} is`),
  });
  return now?.startedAt && (
    <div className="grid justify-items-start gap-1.5">
      <p><Inert text={now.name} /> started at <When at={now.startedAt} />. <span className="text-muted-foreground">The project’s other checks wait until it ends.</span></p>
      <Act change={change} shown={shown} off={stopping === key(now) && "Stopping…"} onAct={({ check }) =>
        void change.send<Task, Stop>(paths.phase(phase.id) + "/checks/stop", check, {
          say: (task) => {
            const is = task.phaseDetails.find((p) => p.id === phase.id)?.checks.find((c) => key(c) === key(check));
            return is?.state === "running" ? `Stopping ${check.name}` : is?.state === "cancelled" ? `Stopped ${check.name}` : `${check.name} had already ended`;
          },
          done: () => setStopping(key(check)), shows: paths.read.task(phase.taskId), focus: "checks",
        })}>Stop <Inert text={now.name} /></Act>
    </div>
  );
}

const key = ({ name, commit, attempt }: Pick<Checked, "name" | "commit" | "attempt">) => `${commit} ${attempt} ${name}`;

function RunAgain({ phase, commit, checks, busy }: { phase: Phase; commit: string; checks: SeenCheck[]; busy: boolean }) {
  const change = useChange();
  // The owner waits for these to end, and however they do, running them again is the same.
  const names = checks.map((c) => c.name);
  const shown = useShown({ commit, names, checks }, { commit: "the newest save", names: "the checks of this task", checks: () => undefined });
  return (
    <Act change={change} shown={shown} off={busy && "They are running now."} onAct={(was) =>
      void change.send<Task, RunChecks>(paths.phase(phase.id) + "/checks", { commit: was.commit, checks: was.checks }, {
        say: "The checks are running again", shows: paths.read.task(phase.taskId),
      })}>Run the checks again</Act>
  );
}

function PhaseLog({ phase }: { phase: Phase }): ReactNode {
  const run = phase.run!;
  return (
    <>
      <p className="font-sans text-base text-muted-foreground">
        Oldest line first. Worker {run.generation} started <When at={run.startedAt} />.
      </p>
      <Log path={paths.read.log(phase.id)} run={run} />
    </>
  );
}
