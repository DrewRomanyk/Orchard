import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import * as paths from "../api/paths.ts";
import type { ArchivedProject, ArchiveProject, Archiving, BringProjectBack, DeleteProject, Project, WatchedFlag } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { DialogFooter, DialogHeader } from "../components/dialog.tsx";
import { PopoverClose } from "../components/popover.tsx";
import { Question, QuestionText, QuestionTitle } from "../components/question.tsx";
import { Close } from "../components/icons.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Field, Missing, Place, Title, Wait, When } from "../ui/parts.tsx";
import { ProjectLine, ProjectName } from "../ui/project.tsx";
import { go, href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useHost, useRead } from "../ui/use.ts";
import { count } from "../ui/words.ts";
import { FlagPlace, LEAVES, NotEnough, ResolveFlag } from "./MovedFlag.tsx";
import { oneWorker, Worker } from "./Pause.tsx";

// An archived project is in no list, nothing in it runs, and nothing of it is deleted. It comes back paused.
// Only from here it can be deleted, and that takes what Orchard has of it, never the owner's repository.

/** Where a refusal appears if its button has gone. */
const PLACE = "archive";

const at = (id: string, tap: "archive" | "bring-back" | "delete") => `${paths.project(id)}/${tap}`;

/** The project that this page archived last, until the owner does something else. */
let last: ArchivedProject | undefined;
const watchers = new Set<() => void>();
const offer = (next: ArchivedProject | undefined) => {
  last = next;
  for (const tell of watchers) tell();
};
const watch = (tell: () => void) => {
  watchers.add(tell);
  return () => void watchers.delete(tell);
};

const bodyOf = ({ newest, running, openTasks, pullRequests, waitedForBy }: Archiving): Omit<ArchiveProject, "requestId"> => ({
  newest, openTasks,
  stops: running.map(({ phaseId, generation }) => ({ phaseId, generation })),
  pullRequests: pullRequests.map(({ taskId, number }) => ({ taskId, number })),
  waitedForBy: waitedForBy.map(({ taskId }) => taskId),
});

function useArchive(project: Project, blocked: () => void, near = PLACE) {
  const host = useHost();
  const change = useChange(near);
  const send = (now: Archiving) => void change.send<ArchivedProject[], ArchiveProject>(at(project.id, "archive"), bodyOf(now), {
    say: `${project.name} is archived`, shows: paths.read.archived,
    refused: ({ archiveBlocked }) => {
      if (!archiveBlocked) return;
      const path = paths.read.archiving(project.id);
      host.renew(path, (was) => ({ ...was, ...archiveBlocked }));
      blocked();
      void host.again(path);
    },
    done: (all) => offer(all.find(({ id }) => id === project.id)),
    next: () => go(href(["home"])),
  });
  return { change, send };
}

/**
 * One tap is enough, because it can be undone. Only what cannot be undone, such as stopping a worker, is asked about: then
 * `step` is `asks`. What is under way has to be here for that, so a tap before that `waits` for it. `near` is where a refusal
 * belongs if nothing was asked.
 */
export function useArchiving(project: Project, near?: string) {
  const [step, setStep] = useState<"waits" | "failed" | "asks">();
  const host = useHost();
  const path = paths.read.archiving(project.id);
  const now = useRead(path).value;
  const { send } = useArchive(project, () => {
    if (here.current !== path) return;
    setStep("asks");
    focusOn("archiving");
  }, near);
  // Whoever left the page while it waits archives nothing any more.
  const here = useRef<string>(undefined);
  useEffect(() => { here.current = path; return () => { here.current = undefined; }; }, [path]);
  // Each tap waits for itself, and one that was taken back for nothing.
  const tap = useRef(0);
  const decide = (now: Archiving) => {
    const asks = now.running.length || now.waitedForBy.length || now.halfSent.length || now.flags.length;
    setStep(asks ? "asks" : undefined);
    if (asks) focusOn("archiving");
    else send(now);
  };
  return {
    step,
    archive: async () => {
      if (now) return decide(now);
      if (step === "waits") return;
      setStep("waits");
      const mine = ++tap.current;
      await host.again(path);
      if (here.current !== path || tap.current !== mine) return;
      const { value } = host.peek(path);
      if (value) return decide(value);
      setStep("failed");
      focusOn("archiving");
    },
    cancel: (focus: string) => { tap.current++; setStep(undefined); focusOn(focus); },
  };
}

/** `back` is what gets the focus if the owner lets it be. In a `Question` it has the frame of that. */
export function ArchiveArea({ project, step, archive, cancel, back, inQuestion = false }: { project: Project; back: string; inQuestion?: boolean } & ReturnType<typeof useArchiving>) {
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-3 empty:hidden">
      {step !== "asks" && <Place id={PLACE} />}
      {step === "waits" && <p role="status">Looking what is under way in it…</p>}
      {step === "failed" && (
        <div className="note grid justify-items-start gap-2">
          <p id="archiving" tabIndex={-1}><b>Nothing was archived.</b> Orchard could not read what is under way in <ProjectName of={project} />, and archiving can stop it.</p>
          <Button variant="outline" onClick={archive}>Try again</Button>
        </div>
      )}
      {step === "asks" && <ArchiveIt project={project} cancel={() => cancel(back)} inQuestion={inQuestion} />}
    </div>
  );
}

const tasks = (list: Archiving["waitedForBy"]) => (
  <ul className="pl-4.5">{list.map(({ taskId, title }) => <li key={taskId}><a className="text-primary" href={href(["tasks", taskId])}><Inert text={title} /></a></li>)}</ul>
);

function FlagInTheWay({ flag }: { flag: WatchedFlag }) {
  const { taskId, title, artifactId, share } = flag;
  const task = useRead(paths.read.task(taskId)).value;
  const of = task?.rollouts.find((one) => one.id === flag.id && one.artifactId === artifactId && one.shown === flag.shown);
  const name = `archive-flag-${flag.id}`;
  return (
    <li className="grid min-w-0 gap-2 wrap-anywhere">
      <div role="group" aria-labelledby={name} className="grid gap-2">
        <p id={name}>
          <a className="font-semibold text-primary" href={href(["tasks", taskId], { show: "rollout", flag: flag.id })}><Inert text={flag.flag} /></a>
          {" · "}<a className="text-primary" href={href(["tasks", taskId])}><Inert text={title} /></a>
        </p>
        <FlagPlace of={flag} />
        <p>{share === undefined ? "Not known who has it." : share === "0%" ? "Last seen off. It may still open." : <><Inert text={share} /> have it.</>}</p>
        {of && <>
          {of.notEnough && <NotEnough why={of.notEnough} />}
          {(of.state === "asks" || of.state === "off") && <p><Inert text={of.now} /></p>}
          {of.can.includes("leave") && <p className="text-sm text-muted-foreground">{LEAVES}</p>}
        </>}
        <div className="flex flex-wrap items-start gap-2 empty:hidden">
          <ResolveFlag taskId={taskId} of={{ id: flag.id, shown: flag.shown, can: of?.can ?? [] }} focus="archiving" />
        </div>
      </div>
    </li>
  );
}

function ArchiveIt({ project, cancel, inQuestion }: { project: Project; cancel: () => void; inQuestion: boolean }) {
  const Heading = inQuestion ? QuestionTitle : "h2";
  const read = useRead(paths.read.archiving(project.id));
  const { change, send } = useArchive(project, () => focusOn("archiving"));
  const shown = useShown(read.value, {
    newest: "whether this project was paused",
    // One that ended takes nothing from what the owner read.
    running: (was, now) => (now.some((worker) => !was.some((seen) => oneWorker(seen) === oneWorker(worker))) ? "who is at work" : undefined),
    openTasks: "how many tasks are open", pullRequests: "which pull requests are open", waitedForBy: "what waits for it",
    flags: () => undefined,
    halfSent: (was, now) => (now.length > was.length ? "a pull request that did not get to its end" : undefined),
  });
  const blocked = !!read.value?.flags.length;
  return (
    <section className={inQuestion ? "grid grid-cols-[minmax(0,1fr)] gap-3" : cardVariants()} aria-labelledby="archiving">
      <Heading id="archiving" tabIndex={-1} className="pr-9 font-sans text-lg font-semibold">Archive <ProjectName of={project} />?</Heading>
      <Place id={PLACE} />
      <Wait of={read} what="what is under way in it">
        {({ running, waitedForBy, halfSent, flags }) => (
          <>
            {flags.length > 0 && (
              <div className="grid gap-3">
                <p><b>{flags.length === 1 ? "This flag may still be on." : "These flags may still be on."}</b></p>
                <ul className="grid list-none gap-4">{flags.map((flag) => <FlagInTheWay key={flag.id} flag={flag} />)}</ul>
              </div>
            )}
            {running.length > 0 && (
              <div>
                <p><b>{running.length === 1 ? "One is at work, and stops:" : `${running.length} are at work, and stop:`}</b></p>
                <ul className="pl-4.5">{running.map((worker) => <li key={oneWorker(worker)}><Worker of={worker} lead="The Lead" /></li>)}</ul>
                <p className="text-muted-foreground">What was saved is kept. Anything newer is set aside as unfinished.</p>
              </div>
            )}
            {waitedForBy.length > 0 && <div><p>In other projects these go on waiting for it:</p>{tasks(waitedForBy)}</div>}
            {halfSent.length > 0 && <div><p>These pull requests did not get to their end. Finish them or leave them as they are first:</p>{tasks(halfSent)}</div>}
          </>
        )}
      </Wait>
      <div className="btns">
        {blocked ? <Place id={change.place} /> : <Act look="stop" change={change} shown={shown} off={read.value?.halfSent.length ? "First the pull requests above." : undefined} onAct={send}>Archive</Act>}
        <Button variant="outline" onClick={cancel}>{blocked || read.value?.halfSent.length ? "Cancel" : "Not now"}</Button>
      </div>
    </section>
  );
}

/** `quiet` where it is one of several things. */
export function BringBack({ project, name = "Bring back", quiet = false, done }: { project: ArchivedProject; name?: string; quiet?: boolean; done?: () => void }) {
  const change = useChange();
  const { id, pause } = project;
  const shown = useShown({ pause }, { pause: "when it was archived" });
  return (
    <Act change={change} shown={shown} size={quiet ? "sm" : undefined} onAct={(was) => void change.send<Project, BringProjectBack>(at(id, "bring-back"), was, {
      say: `${project.name} is back, and paused`, done: () => done?.(), next: () => go(href(["projects", id])), focus: "paused",
    })}>{name}</Act>
  );
}

/** Stands above the page after the tap, and goes with the next one. */
export function JustArchived() {
  const project = useSyncExternalStore(watch, () => last, () => last);
  const box = useRef<HTMLElement>(null);
  const there = project !== undefined;
  useEffect(() => {
    if (!there) return undefined;
    const tap = (event: Event) => { if (!box.current?.contains(event.target as Node)) offer(undefined); };
    addEventListener("pointerdown", tap, true);
    return () => removeEventListener("pointerdown", tap, true);
  }, [there]);
  return project && (
    <section ref={box} aria-label="Just archived" className="fixed bottom-4 left-1/2 z-40 flex min-h-11 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-lg border border-border bg-popover py-1 pr-1 pl-4 font-sans text-base text-foreground shadow-pop">
      <p className="flex min-w-0"><ProjectLine of={project} /><span className="shrink-0 whitespace-pre"> is archived.</span></p>
      <BringBack key={project.pause} project={project} name="Undo" quiet done={() => offer(undefined)} />
      <Button variant="ghost" size="icon" aria-label="Close" onClick={() => { offer(undefined); focusOn("title"); }}><Close /></Button>
    </section>
  );
}

/** The projects that can come back, and the only place where one is deleted. Nothing is there if there are none. */
export function ArchivedProjects() {
  const all = useRead(paths.read.archived).value;
  return all && all.length > 0 && (
    <section aria-labelledby="archived" className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h2 id="archived" tabIndex={-1} className="font-sans text-lg font-semibold tracking-normal">Archived</h2>
      <ul className="grid list-none grid-cols-[minmax(0,1fr)] divide-y divide-border border-y border-border">
        {all.map((one) => (
          <li key={one.id} className="flex min-h-13.5 flex-wrap items-center gap-x-4 gap-y-2 py-2">
            <div className="min-w-0 flex-[1_1_14rem]">
              <p className="flex font-semibold"><ProjectLine of={one} /></p>
              <p className="text-sm text-muted-foreground"><When at={one.at} />, {count(one.tasks, "task")}</p>
            </div>
            <div className="flex flex-wrap items-start gap-1.5"><BringBack project={one} quiet /><Delete project={one} /></div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Delete({ project }: { project: ArchivedProject }) {
  const { id, name, tasks, onlyHere, pause } = project;
  const [open, setOpen] = useState(false);
  const [typed, set] = useState("");
  const change = useChange();
  const shown = useShown({ pause, name, tasks, onlyHere }, { pause: "when it was archived", name: "its name", tasks: "how many tasks it has", onlyHere: "how many tasks might lose work" });
  return (
    <>
      <Button variant="ghost" size="sm" className="touch:min-h-touch" onClick={() => setOpen(true)}>Delete…</Button>
      <Question open={open} close={() => { setOpen(false); set(""); }} className="w-112">
        <DialogHeader>
          <QuestionTitle>Delete <ProjectName of={project} />?</QuestionTitle>
          <QuestionText>
            {tasks > 0 ? `${count(tasks, "task")} and all threads go` : "All threads go"}, with everything else that Orchard has of it. Only a copy from before an upgrade still has them. Your repository stays as it is.
          </QuestionText>
          {onlyHere > 0 && <p className="font-semibold">{count(onlyHere, "task")} {onlyHere === 1 ? "has" : "have"} work that Orchard couldn’t verify on a local branch. Deleting this project may erase the only copy.</p>}
        </DialogHeader>
        <Field label={`Write “${plain(name)}” to go on`}>
          {(ids) => <input {...ids} value={typed} autoComplete="off" spellCheck={false} onChange={(e) => set(e.target.value)} />}
        </Field>
        <DialogFooter>
          <PopoverClose render={<Button variant="outline" />}>Keep it</PopoverClose>
          <Act look="stop" change={change} shown={shown} off={typed.trim() !== plain(name).trim() && "First write its name."} onAct={(was) =>
            void change.send<ArchivedProject[], DeleteProject>(at(id, "delete"), { pause: was.pause, name: was.name, onlyHere: was.onlyHere }, {
              say: `${name} is deleted`, shows: paths.read.archived, done: () => setOpen(false), focus: ["archived", "title"],
            })}>Delete</Act>
        </DialogFooter>
      </Question>
    </>
  );
}

/** For the pages of a project that is in no list. */
export function NoProject({ id }: { id: string }) {
  const all = useRead(paths.read.archived);
  const one = all.value?.find((project) => project.id === id);
  if (!one) return all.value || all.refusal ? <Missing title="This project does not exist" /> : null;
  return (
    <div className="mx-auto grid w-full max-w-[calc(var(--col-reading)+2*var(--gutter))] grid-cols-[minmax(0,1fr)] justify-items-start gap-3 px-(--gutter) pt-4 pb-16 font-sans text-base sm:pt-7">
      <Title name={one.name} className="font-sans text-xl font-bold tracking-tight"><ProjectName of={one} /> is archived</Title>
      <p>Archived <When at={one.at} />, with {count(one.tasks, "task")}. It comes back paused. No agent starts. Checks and accepted branches go on.</p>
      <BringBack project={one} />
    </div>
  );
}
