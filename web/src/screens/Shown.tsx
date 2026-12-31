import { useMemo, useState, type ComponentProps, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Check as Checked, Decided, Phase, Project, RunChecks, SeenCheck, StopCheck as Stop, Task } from "../api/types.ts";
import { cn } from "cn";
import { buttonVariants } from "../components/button.tsx";
import { Check, Failed } from "../components/icons.tsx";
import { DockBeside, DockPlace } from "../frame/Bar.tsx";
import { Glyph } from "../frame/Glyph.tsx";
import { PanelLink, PanelTitle } from "../frame/SidePanel.tsx";
import { Inert, OneName } from "../text/Text.tsx";
import { menuOf } from "../ui/more.tsx";
import { Commit, comparisonOf, ExactLink, readComparison, type Target } from "../ui/comparison.tsx";
import { Act, Output, Quote, Wait, When } from "../ui/parts.tsx";
import { ofStep } from "../ui/changes.ts";
import { href, usePlace } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useRead } from "../ui/use.ts";
import { checkWord, isRunning, list, short } from "../ui/words.ts";
import { OlderChecks } from "./OlderChecks.tsx";
import { Files } from "./Files.tsx";
import { Conversation, type Line } from "../talk/Conversation.tsx";
import type { Rewords } from "../talk/Own.tsx";
import { yesFor } from "./facts.ts";
import { useAccounts } from "./Limit.tsx";
import { TalkOf } from "./TaskWork.tsx";

// What an agent did and made, at the right beside the task: its thread, its changes and its checks.

export type Made = "talk" | "changes" | "checks";

/** For the address of the panel. `of` is an exact commit or a set-aside ref. With `since` it is only what one try changed, which stands there as Git writes a range. */
export const panelOf = (what: Made, { taskId, id }: Pick<Phase, "taskId" | "id">, of?: string, since?: string): string => [what, taskId, id, ...(of === undefined ? [] : [since === undefined ? of : `${since}..${of}`])].join(".");

/** Opens it beside the task. From what stands `beside` another page already, it opens the task with it. */
export const ToMade = ({ what, phase, of, since, beside, ...props }: Omit<ComponentProps<"a">, "href"> & { what: Made; phase: Phase; of?: string | undefined; since?: string | undefined; beside?: true | undefined }) => {
  const panel = panelOf(what, phase, of, since);
  const menu = what === "changes" && of !== undefined && !beside ? menuOf(panel) : {};
  return beside ? <a {...props} href={href(["tasks", phase.taskId], { panel })} /> : <PanelLink {...props} {...menu} panel={panel} />;
};

const NAMES: Record<Made, string> = { talk: "Thread", changes: "Changes", checks: "Checks" };

/** `of` is "t12.p34", or "t12.p34.a41f09c2be70" for one exact commit. */
export function MadePanel({ what, of }: { what: Made; of: string }) {
  const { path } = usePlace();
  const [taskId = "", phaseId, ...rest] = of.split(".");
  const version = rest.join(".");
  const exact = version ? readComparison(version) : undefined;
  const loaded = useRead(paths.read.task(taskId));
  const project = useRead(paths.read.projects).value?.find((one) => one.id === loaded.value?.projectId);
  const accounts = useAccounts().value;
  return (
    <DockBeside>
      <Wait of={loaded} what="the task">
        {(whole) => {
          const task = ofStep(whole, phaseId);
          const matches = task.phaseDetails.filter((one) => one.id === phaseId && one.taskId === taskId);
          const phase = task.id === taskId && matches.length === 1 ? matches[0] : undefined;
          return (
            <div className="@container flex min-h-full flex-col [--gutter:1rem]">
              <PanelTitle inTab={what === "talk" && !!phase && path[0] === "tasks" && path[1] === task.id} name={`${NAMES[what]}: ${task.title}`}>{NAMES[what]}{phase && <span className="font-normal text-muted-foreground"> of <Inert text={phase.name} />{task.change && <>, <Inert text={task.change.title} /></>}</span>}</PanelTitle>
              <div className={`mx-auto grid w-full grid-cols-[minmax(0,1fr)] gap-4 px-(--gutter) pt-4 pb-10 ${what === "changes" ? "max-w-300" : "max-w-232"}`}>
                {!phase ? <p>This step is not here any more.</p>
                  : what === "talk" ? <TalkOf phase={phase} task={task} accounts={accounts} />
                  : rest.length && !exact ? <p>This comparison address is incomplete.</p>
                  : what === "changes" ? <ChangesPage phase={phase} task={task} of={exact?.of} since={exact?.since} target={exact?.target} />
                  : <ChecksPage phase={phase} task={task} project={project} of={exact?.of} />}
              </div>
              <DockPlace />
            </div>
          );
        }}
      </Wait>
    </DockBeside>
  );
}

const Which = ({ on, children, ...to }: { on: boolean; phase: Phase; of?: string; children: ReactNode }) => (
  <ToMade {...to} what="changes" aria-current={on || undefined} className={cn(buttonVariants({ variant: "outline" }), "text-foreground no-underline aria-[current=true]:bg-accent touch:min-h-touch")}>{on && <Check />}{children}</ToMade>
);

/** The runs that left edits after their last save, newest first. */
export const asidesOf = (phase: Phase) => [phase.run, ...phase.history].flatMap((run) => (run?.setAside ? [{ generation: run.generation, ...run.setAside }] : []));

/** Only an agent that goes on after an interrupt gets the edits that it had not saved. */
export const whoTakes = ({ generation, takenBy, goesAlong }: ReturnType<typeof asidesOf>[number]) =>
  takenBy !== undefined ? `Worker ${takenBy} went on with the edits of worker ${generation}.`
  : goesAlong ? `The same agent goes on with the edits of worker ${generation} as soon as its end is confirmed.`
  : undefined;

/** Files of one exact commit or set-aside ref. The answer says itself what it compares, and that is what is shown. */
function ChangesPage({ phase, of, since, task, target }: { target: Target | undefined; phase: Phase; of: string | undefined; since: string | undefined; task: Task }) {
  const reviewed = task.review !== undefined;
  const asides = asidesOf(phase);
  const aside = asides.find((one) => one.ref === of);
  const newest = phase.save;
  const wanted = of ?? newest?.commit;
  const tried = since === undefined ? undefined : phase.tries?.all.find((one) => one.from === since && one.to === of);
  const saved = wanted !== undefined && !aside;
  const sent = target && "sent" in target ? target.sent : undefined;
  const pinned = target && "from" in target ? target : undefined;
  const proposal = pinned?.proposal;
  const allowed = proposal !== undefined && phase.result?.id === proposal && !since;
  const preview = useRead(allowed ? paths.read.pullRequest(task.id, phase.status === "result" ? proposal : undefined) : undefined);
  const ordinary = useRead(wanted === undefined || proposal !== undefined ? undefined : paths.read.changes(phase.id, wanted, since));
  const changes = proposal === undefined ? ordinary : preview.value ? { value: preview.value.changes } : preview.refusal ? { refusal: preview.refusal } : {};
  if (sent && (since || task.pullRequest?.commit !== sent || task.pullRequest.work !== wanted || task.pullRequest.resultId !== phase.result?.id)) return <p>This sent commit is no longer available.</p>;
  if (proposal !== undefined && (!allowed || preview.value && preview.value.sends.resultId !== proposal)) return <p>This pull request comparison is no longer available.</p>;
  return (
    <>
      {asides.length > 0 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Which changes">
          <Which on={!aside} phase={phase}>Saved work</Which>
          {asides.map((one) => <Which key={one.generation} on={one === aside} phase={phase} of={one.ref}>Set aside from worker {one.generation}</Which>)}
        </div>
      )}
      {aside && <p className="note">Unfinished edits from after the last save. They may be half done. {whoTakes(aside) ?? "They are not part of any save, result or check, and the next worker does not get them."}</p>}
      {since !== undefined && <p className="note" role="status">This is only what {tried ? `try ${tried.n} of ${tried.of}` : "one try"} changed. <ToMade what="changes" phase={phase} of={of} className="text-primary">See all changes up to there</ToMade></p>}
      {since === undefined && saved && newest && wanted !== newest.commit && (
        <p className="note" role="status">
          This is not the newest save. <ToMade what="changes" phase={phase} of={newest.commit} className="text-primary">See save {newest.number}</ToMade>
        </p>
      )}
      {wanted === undefined ? <p>Nothing is saved yet.</p> : (
        <Wait of={changes} what="the changes">
          {(answer) => {
            if (pinned && (answer.from !== pinned.from || answer.to !== pinned.to)) return <p>This comparison is no longer available. The files have changed.</p>;
            const path = pinned?.file;
            const files = path === undefined ? answer.files : answer.files.filter((one) => one.path === path);
            const more = path === undefined ? answer.more : answer.more.filter((one) => one.path === path);
            const count = files.length + more.length;
            const panel = comparisonOf(phase, wanted, since, { from: answer.from, to: answer.to, ...(proposal && { proposal }) });
            if (answer.of !== wanted || (since !== undefined && answer.from !== since) || (!aside && !proposal && answer.to !== wanted)) {
              return <p className="note bad">Orchard answered about another commit, so its files are not shown here.</p>;
            }
            return (
              <>
                {sent && <p>Files of the save sent as <code title={sent}>{short(sent)}</code>.</p>}
                <p className="font-sans text-base text-muted-foreground">
                  <ExactLink panel={panel}>From <code>{short(answer.from)}</code> to {aside ? "the edits set aside" : <code>{short(answer.to)}</code>}</ExactLink>
                  {since === undefined && saved && wanted === newest?.commit && <>, save {newest.number}: <Quote text={newest.note} /></>}
                </p>
                {path !== undefined && <p><ExactLink panel={panel}>All files</ExactLink> · <OneName text={path} /></p>}
                {path !== undefined && count !== 1 ? <p>{count ? "More than one file has this name." : "This file is not in this comparison."}</p>
                  : path !== undefined && more.length ? <p>Only the name is available.</p>
                  : count ? <Files changes={{ ...answer, files, more }} at={{ phase, since, proposal }} reviewed={reviewed && !aside} /> : <p>No file changed.</p>}
              </>
            );
          }}
        </Wait>
      )}
    </>
  );
}

/** How a check ended. One that ran more than once on this commit says so. */
export const ended = ({ state, attempt }: Pick<Checked, "state" | "attempt">) => checkWord[state] + (attempt > 1 ? `, run ${attempt}` : "");

/**
 * Every check that counts for this task, on one exact commit. One without a result there counts as not run.
 * The project can have other ones by now, so its own list says nothing about a task.
 */
export const checksFor = (commit: string, phase: Phase): Checked[] =>
  phase.checks.map((c) => (c.commit === commit ? c : { name: c.name, state: "waiting", commit, attempt: 0 }));

/**
 * How the checks stand on one exact commit, to read. The Host has them for the current work only. Once the work went on from a
 * result, there is what its decision rested on, with that decision as `then`. Undefined if neither says anything about this commit.
 */
export function checksOn(commit: string, phase: Phase): { all: Checked[]; then?: Decided } | undefined {
  const { checks, save, result } = phase;
  if (checks.length > 0 ? checks.some((c) => c.commit === commit) : commit === (save ?? result)?.commit) return { all: checksFor(commit, phase) };
  const then = result?.commit === commit ? result.decision : undefined;
  return then?.checks && { all: then.checks.map((one) => ({ ...one, commit })), then };
}

/** One that still ran at a decision does not run now, so it has no sign that says so. */
export const signOf = (state: Checked["state"], then: Decided | undefined): Checked["state"] => (then && state === "running" ? "waiting" : state);
/** Neither do its words say so. */
export const saidOf = (state: Checked["state"], then: Decided | undefined): string =>
  (then && state === "running" ? "Had not ended" : then && state === "waiting" ? "Had not run" : checkWord[state]);

const SIGNS: Record<Checked["state"], ReactNode> = {
  pass: <Glyph state="done" />, running: <Glyph state="working" />, fail: <Failed className="size-4 shrink-0 text-destructive" />,
  waiting: <Glyph state="waiting" />, cancelled: <Glyph state="dropped" />, skipped: <Glyph state="dropped" />, unknown: <Glyph state="waiting" />,
};
export const CheckSign = ({ state }: { state: Checked["state"] }) => SIGNS[state];

/** What the waiting checks of a phase wait for, if that runs elsewhere. The task of a check that runs here says so itself. */
export function WaitsForCheck({ phase, commit, project }: { phase: Phase; commit: string; project: Project | undefined }) {
  const now = project?.runningCheck;
  const wait = phase.checks.some((c) => c.state === "waiting" && c.commit === commit);
  if (!now || !wait || phase.checks.some((c) => c.startedAt)) return null;
  return (
    <p>
      A project runs one check at a time. These wait for “<Inert text={now.name} />”, which started at <When at={now.startedAt} /> for{" "}
      {now.taskId === phase.taskId ? "another phase of this task" : <a className="text-primary" href={href(["tasks", now.taskId], { show: "checks" })}><Inert text={now.title} /></a>}.
    </p>
  );
}

const PART = "grid grid-cols-[minmax(0,1fr)] gap-2.5";

/** What Orchard ran itself, and what the worker only says. Without an exact commit it is about the newest save. */
function ChecksPage({ phase, task, project, of }: { phase: Phase; task: Task; project: Project | undefined; of: string | undefined }) {
  const dropped = task.stage === "dropped";
  const newest = phase.save;
  const commit = of ?? newest?.commit;
  const on = commit === undefined ? undefined : checksOn(commit, phase);
  const { all: checks, then } = on ?? { all: [] };
  const live = on !== undefined && !then;
  const claims = live || commit === undefined ? phase.evidence : phase.evidence.filter((e) => e.commit === commit);
  const busy = checks.some((c) => c.state === "running");
  return (
    <>
      {!dropped && <OlderChecks task={task} project={project} focus="checks" />}
      {commit && newest && commit !== newest.commit && (
        <p className="note" role="status">
          This is not the newest save. <ToMade what="checks" phase={phase} of={newest.commit} className="text-primary">See the checks of save {newest.number}</ToMade>
        </p>
      )}
      <section className={PART}>
        <div className="flex min-h-8.5 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 id="checks" tabIndex={-1} className="text-title font-semibold">Must pass</h2>
          {live && commit && checks.length > 0 && !dropped && <RunAgain phase={phase} commit={commit} checks={checks.map(({ name, state, attempt }) => ({ name, state, attempt }))} busy={busy} />}
        </div>
        {checks.length === 0 && <p>{commit && !on ? <>How the checks stood on <Commit task={task} phase={phase} commit={commit} /> is not known here any more.</> : then ? "This task had no checks then." : commit ? "This task has no checks." : "Nothing is saved yet, so there is nothing to check."}</p>}
        {live && checks.some((c) => ["running", "waiting"].includes(c.state)) && <Running phase={phase} checks={checks} />}
        {commit && !dropped && <WaitsForCheck phase={phase} commit={commit} project={project} />}
        {checks.length > 0 && (
          <ul className="list-none divide-y divide-border border-y border-border">
            {checks.map((c) => (
              <li key={c.name} className="px-1.5 py-2">
                <p className="grid min-h-6 grid-cols-[auto_minmax(0,1fr)_minmax(0,11rem)] items-center gap-2.5"><CheckSign state={signOf(c.state, then)} /><b className="font-semibold"><Inert text={c.name} /></b><span className={c.state === "fail" ? "text-destructive" : "text-muted-foreground"}>{saidOf(c.state, then)}{c.attempt > 1 && `, run ${c.attempt}`}</span></p>
                {c.output && <div className="pl-5"><Output text={c.output} state={c.state} /></div>}
              </li>
            ))}
          </ul>
        )}
        {commit && then && checks.length > 0 && (
          <p className="text-sm text-muted-foreground">
            So they stood on <Commit task={task} phase={phase} commit={commit} /> when {then.leadSaid === undefined ? "you" : "the Lead"} {then.kind === "accepted" ? "accepted it" : "sent it back"}, <When at={then.at} />. What they printed is not kept with that.
          </p>
        )}
        {live && commit && checks.length > 0 && <p className="text-sm text-muted-foreground">Orchard ran these itself, on a clean copy of <Commit task={task} phase={phase} commit={commit} />.</p>}
      </section>
      <section className={`${PART} mt-3`}>
        <h2 className="text-title font-semibold">What the worker says it showed</h2>
        {claims.length === 0 ? <p className="text-muted-foreground">{commit !== undefined && !live ? "The worker claimed nothing about this commit." : isRunning(phase) ? "No claims yet." : "The worker left no evidence."}</p> : (
          <>
            <p className="text-sm text-muted-foreground">These are the worker’s own claims. Orchard did not check them.</p>
            <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-3">
              {claims.map((e, i) => (
                <li key={i} className={`grid grid-cols-[minmax(0,1fr)] gap-1 border-l-3 border-input pl-3.5 ${e.current ? "" : "border-dashed"}`}>
                  <p className="flex flex-wrap gap-x-2 text-sm text-muted-foreground"><b className="font-semibold">{e.current ? "Claim" : "Outdated claim"}</b><span>{e.current ? "For" : e.commit === phase.save?.commit ? "For an earlier result of" : "For the older commit"} <Commit task={task} phase={phase} commit={e.commit} /></span></p>
                  <p><Inert text={e.claim} /></p>
                  {([["For", e.point], ["How", e.method], ["Seen", e.observed], ["Shown in", e.file && list([e.before, e.file].flatMap((one) => one?.name ?? []))]] as const).map(([name, text]) => text && (
                    <p key={name} className="text-muted-foreground"><b className="font-semibold">{name}:</b> <Inert text={text} /></p>
                  ))}
                </li>
              ))}
            </ul>
          </>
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

/** What an agent with the owner's own logins did outside of Orchard stands in no log. */
export const OWN_LOGINS = "It could use your own logins, so Orchard cannot know all that it did.";

/** Where the owner changes a note to this phase. */
export const notesOf = (phase: Phase, task: Task): Rewords => ({ path: `${paths.phase(phase.id)}/notes/change`, interrupts: `${paths.phase(phase.id)}/notes/interrupt`, shows: paths.read.task(task.id), over: phase.status === "done", design: yesFor(task, phase) });

/** The owner's notes to this phase, as their messages in its conversation. */
export const notesTo = (phase: Phase): Line[] => [...phase.takenUp, ...phase.waiting]
  .flatMap(({ id, first, text, at, fate, outdated }): Line[] => (fate ? [{ n: 0, id, ...(first !== undefined && { first }), ...(outdated && { outdated }), from: "owner", by: "", at, text, fate, state: fate.state === "read" ? "answered" : fate.state === "got" ? "with_lead" : "waits" }] : []))
  .sort((a, b) => a.at.localeCompare(b.at));

/** What happens once a worker ended without a result. Orchard says it itself if it tries again, or why it does not. */
function afterwards({ status, tries }: Phase, { stage }: Task): string | undefined {
  if (stage === "dropped") return "The task was dropped, so nobody goes on.";
  if (status === "left_out") return "You went on without this step, so nobody takes it up again.";
  const next = tries?.next;
  return next ? `${next.says}${next.is === "owner" ? " It is yours to decide." : ""}` : "It goes on once you tap Continue, and the next agent gets what was not read.";
}

/** `named`: the field below says already who its last worker is. `trayed`: the notes that wait stand there too. */
export function PhaseLog({ phase, task, named, trayed }: { phase: Phase; task: Task; named: boolean; trayed: boolean }): ReactNode {
  const notes = useMemo(() => notesTo(phase), [phase]);
  return (
    <>
      {phase.run?.ownLogins && <p className="text-sm text-muted-foreground">{OWN_LOGINS}</p>}
      <Conversation to={{ is: "worker", log: paths.read.log(phase.id), atWork: isRunning(phase), run: phase.run, before: phase.history, namedElsewhere: named ? phase.run?.generation : undefined, rewords: notesOf(phase, task), trayed, next: afterwards(phase, task) }} talk={notes} accounts={useAccounts().value} fromTop />
    </>
  );
}
