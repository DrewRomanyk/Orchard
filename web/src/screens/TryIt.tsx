import { useRef, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { HowToTry, Phase, PhaseResult, Preview, StartPreview, StopPreview, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { toSettings } from "../ui/groups.ts";
import { Act, Output } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useHandsOver, useRead, useStatus } from "../ui/use.ts";
import { joinCommand, short } from "../ui/words.ts";
import type { TaskView } from "./Task.tsx";

const idOf = (phase: Phase) => `try-${phase.id}`;
const goesOn = (one: Preview) => one.state !== "ended";

/**
 * The owner opens the project's page as this result changes it. There is one at a time in the whole
 * Orchard, so it can also be the one of another project. `waits` says that nobody decided this result.
 */
export function TryIt({ result, phase, view, waits }: { result: PhaseResult; phase: Phase; view: TaskView; waits: boolean }) {
  const { value } = useRead(paths.read.previews);
  const { project, task } = view;
  const one = value?.[0];
  const busy = one !== undefined && goesOn(one);
  const own = one?.phaseId === phase.id && (busy || !result.decision) ? one : undefined;
  const earlier = own !== undefined && own.resultId !== result.id;
  // Whoever wrote what is reviewed would run their program with it, so the Host never starts one.
  if (task.review || !own && !(waits && project)) return null;
  if (!own && !project?.howToTry) {
    const settings = <a className="text-primary" href={toSettings(project!.id, "work", "try")}>the settings of the project</a>;
    if (project!.proposedToTry) return <p>A worker proposes how you can open this project’s page. You can agree in {settings}.</p>;
    return (
      <p className="text-sm text-muted-foreground">
        To open the page of this project as a result changes it, name the program that serves it
        in {settings}.
      </p>
    );
  }
  return (
    <Part phase={phase}>
      {own && <Own one={own} earlier={earlier} current={waits && !earlier} phase={phase} />}
      {!own && one && busy && <Elsewhere one={one} phase={phase} task={view.task} />}
      {waits && project?.howToTry && <Tap how={project.howToTry} newest={value && { id: one?.id }} result={result} phase={phase} busy={busy} again={own !== undefined && !earlier} />}
    </Part>
  );
}

/** If somebody decides elsewhere, all of it goes. The result is then the nearest thing to have the focus. */
function Part({ phase, children }: { phase: Phase; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  useHandsOver(box, `r-${phase.id}`);
  return (
    <section ref={box} aria-labelledby={idOf(phase)} className="grid grid-cols-[minmax(0,1fr)] gap-2.5 rounded-lg border border-border px-4 py-3">
      <h3 id={idOf(phase)} tabIndex={-1} className="text-base font-semibold">Try it yourself</h3>
      {children}
    </section>
  );
}

/** `busy` hides it while one runs. It stays, so that it says afterwards what changed meanwhile. */
function Tap({ how, newest, result, phase, busy, again }: { how: HowToTry; newest: { id: string | undefined } | undefined; result: PhaseResult; phase: Phase; busy: boolean; again: boolean }) {
  const change = useChange(`phase ${phase.id}`);
  const shown = useShown(newest && { result: { resultId: result.id, commit: result.commit }, howToTry: how, newest: newest.id }, {
    result: (was, now) => `the result, from commit ${short(was.commit)} to ${short(now.commit)}`, howToTry: "the command that serves the page",
    // It says nothing about this result, and the Host starts no second one.
    newest: () => undefined,
  });
  if (busy) return null;
  return (
    <ForNow phase={phase}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        <div className="min-w-0 flex-1 basis-60">
          <p>This runs code that an agent wrote, on this computer, and gives you a link. <span className="text-muted-foreground">It is no check.</span></p>
          <p className="truncate text-sm text-muted-foreground [&_*]:whitespace-nowrap" title={joinCommand(how.command)}>With <code><Inert text={joinCommand(how.command)} /></code></p>
        </div>
        <Act change={change} shown={shown} onAct={({ result, howToTry, newest }) =>
          void change.send<Preview[], StartPreview>(`${paths.phase(phase.id)}/preview`, { ...result, howToTry, ...(newest !== undefined && { newest }) }, {
            say: "It is starting", shows: paths.read.previews, focus: idOf(phase),
          })}>{again ? "Try it again" : "Try it"}</Act>
      </div>
    </ForNow>
  );
}

/** What is there only for a while. If the focus is in it when it goes, the heading gets it. */
function ForNow({ phase, children }: { phase: Phase; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useHandsOver(box, idOf(phase));
  return <div ref={box} className="grid grid-cols-[minmax(0,1fr)] gap-2.5">{children}</div>;
}

/** `current` says that this result still waits for the owner. Otherwise Orchard ends it at its next look. */
function Own({ one, earlier, current, phase }: { one: Preview; earlier: boolean; current: boolean; phase: Phase }) {
  const { online } = useStatus();
  const change = useChange(`phase ${phase.id}`);
  const { address, howToTry: { note } } = one;
  // The Host says no more than that it starts, also when it only looks again.
  const [opened, open] = useState<string>();
  if (one.state === "open" && opened !== one.id) open(one.id);
  const state = current || !goesOn(one) ? one.state : "stopping";
  // Without Orchard nobody knows whose program answers there. After the tap on Stop the owner is done with it.
  const link = state === "open" && online && !change.busy ? address : undefined;
  return (
    <>
      <p role="status">
        {earlier && "This is about an earlier result of this phase. "}
        {!online && state !== "ended" ? <b>Nobody knows how it stands until Orchard answers again.</b>
          : state === "starting" ? <><b>{opened === one.id ? "There is no link right now." : "It is not open yet."}</b> The link appears here once Orchard is sure that this program answers, and no other one.</>
          : state === "open" ? <><b>It is open.</b> It ends when you stop it, decide about this result or stop Orchard, and after an hour.</>
          : state === "stopping" ? <b>It is being stopped.</b>
          : <><b>It ended.</b> {one.why && <Inert text={one.why} />}</>}
      </p>
      {link && (
        <ForNow phase={phase}>
          <p><a className="font-semibold text-primary" href={link} target="_blank" rel="noopener noreferrer">Open the page in a new tab</a></p>
          {note && <p><Inert text={note} /></p>}
          <p className="text-sm text-muted-foreground">
            This link works on the computer that Orchard runs on. If you sit at another one, first forward
            port {new URL(link).port} to it through ssh, with the same number on both sides. Close the tabs of
            earlier tries: after a reload they could show this one.
          </p>
        </ForNow>
      )}
      {(state === "starting" || state === "open") && <ForNow phase={phase}><Stop key={one.id} one={one} phase={phase} change={change}>Stop trying it</Stop></ForNow>}
      {/* What an earlier result printed would look like it came from this one. */}
      {!earlier && one.output && <Output key={one.id} text={one.output} state={state === "ended" ? "fail" : "running"} live={state !== "ended"} />}
    </>
  );
}

function Elsewhere({ one, phase, task }: { one: Preview; phase: Phase; task: Task }) {
  const change = useChange(`phase ${phase.id}`);
  const project = useRead(paths.read.projects).value?.find(({ id }) => id === one.projectId);
  const other = one.taskId === task.id ? task.phaseDetails.find((p) => p.id === one.phaseId)?.name : undefined;
  return (
    <>
      <p role="status">
        {one.state === "stopping" ? "Orchard is stopping a result of" : "Only one result can be open at a time, and now it is one of"}
        {" "}<a className="text-primary" href={href(["tasks", one.taskId], { phase: one.phaseId })}><Inert text={other ?? one.title} /></a> in {other === undefined ? project ? <ProjectName of={project} /> : <Inert text={one.project} /> : "this task"}.
      </p>
      {one.state !== "stopping" && <ForNow phase={phase}><Stop key={one.id} one={one} phase={phase} change={change}>Stop the other one</Stop></ForNow>}
    </>
  );
}

function Stop({ one, phase, change, children }: { one: Preview; phase: Phase; change: ReturnType<typeof useChange>; children: ReactNode }) {
  const shown = useShown({ previewId: one.id }, { previewId: "what is being tried" });
  return (
    <Act change={change} shown={shown} onAct={(was) =>
      void change.send<Preview[], StopPreview>("/api/previews/stop", was, { say: "Stopping it", shows: paths.read.previews, focus: idOf(phase) })}>{children}</Act>
  );
}
