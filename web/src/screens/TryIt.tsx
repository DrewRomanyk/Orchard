import { useRef, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { HowToTry, Phase, PhaseResult, Preview, StartPreview, StopPreview, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogContent, DialogTitle } from "../components/dialog.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Output, Place } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useHandsOver, useRead, useStatus } from "../ui/use.ts";
import { joinCommand, short } from "../ui/words.ts";
import type { TaskView } from "./Task.tsx";

const idOf = (phase: Phase) => `try-${phase.id}`;
const placeOf = (phase: Phase) => `try ${phase.id}`;
const goesOn = (one: Preview) => one.state !== "ended";

const LABEL = { starting: "Starting…", open: "It is open", stopping: "Stopping…" };

/**
 * The owner opens the project's page as this result changes it. There is one at a time in the whole Orchard, so it can
 * also be the one of another project. `waits` says that nobody decided this result. The button stands with what the
 * worker shows. Everything else is in a dialog, so whatever happens there moves nothing that decides.
 */
export function useTryIt({ result, phase, view, waits }: { result: PhaseResult; phase: Phase; view: TaskView; waits: boolean }): { button: ReactNode; dialog: ReactNode } | undefined {
  const { value } = useRead(paths.read.previews);
  const [open, setOpen] = useState(false);
  const { project, task } = view;
  const one = value?.[0];
  const busy = one !== undefined && goesOn(one);
  const own = one?.phaseId === phase.id && (busy || !result.decision) ? one : undefined;
  const earlier = own !== undefined && own.resultId !== result.id;
  const how = waits ? project?.howToTry : undefined;
  // Whoever wrote what is reviewed would run their program with it, so the Host never starts one.
  if (task.review || !own && !how && !(waits && project?.proposedToTry)) return undefined;
  return {
    button: <Button variant="link" className="px-1.5" aria-haspopup="dialog" onClick={() => setOpen(true)}>{own && !earlier && own.state !== "ended" ? LABEL[own.state] : "Try it"}</Button>,
    dialog: (
      // What is in it changes its height by itself, so a tap that comes late can be beside it. It must not close it, or
      // the next one would be on what lies below.
      <Dialog open={open} onOpenChange={setOpen} disablePointerDismissal>
        <DialogContent className="max-w-2xl">
          <Part phase={phase}>
            {own && <Own one={own} earlier={earlier} current={waits && !earlier} phase={phase} />}
            {!own && one && busy && <Elsewhere one={one} phase={phase} task={task} />}
            {how && <Tap how={how} newest={value && { id: one?.id }} result={result} phase={phase} busy={busy} again={own !== undefined && !earlier} />}
            {!own && !how && project && (
              <p>A worker says how the page of this project is served. Look at it in <a className="font-semibold text-primary" href={href(["projects", project.id, "settings"])}>the settings of the project</a> and take it over there. Then you can open the page here.</p>
            )}
            <Place id={placeOf(phase)} />
          </Part>
        </DialogContent>
      </Dialog>
    ),
  };
}

/** If somebody decides elsewhere, all of it goes. The result is then the nearest thing to have the focus. */
function Part({ phase, children }: { phase: Phase; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useHandsOver(box, `r-${phase.id}`);
  return (
    <div ref={box} className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
      <DialogTitle id={idOf(phase)} tabIndex={-1} className="pr-9">Try it yourself</DialogTitle>
      {children}
    </div>
  );
}

/** `busy` hides it while one runs. It stays, so that it says afterwards what changed meanwhile. */
function Tap({ how, newest, result, phase, busy, again }: { how: HowToTry; newest: { id: string | undefined } | undefined; result: PhaseResult; phase: Phase; busy: boolean; again: boolean }) {
  const change = useChange(placeOf(phase));
  const shown = useShown(newest && { result: { resultId: result.id, commit: result.commit }, howToTry: how, newest: newest.id }, {
    result: (was, now) => `the result, from commit ${short(was.commit)} to ${short(now.commit)}`, howToTry: "the command that serves the page",
    // It says nothing about this result, and the Host starts no second one.
    newest: () => undefined,
  });
  if (busy) return null;
  return (
    <ForNow phase={phase}>
      <p>
        Orchard starts the project’s program from commit <code>{short(result.commit)}</code> and gives you a link.
        {" "}<b>This runs code that an agent wrote, on this computer.</b> It proves nothing and is no check.
      </p>
      <p className="text-sm text-muted-foreground">Runs <code><Inert text={joinCommand(how.command)} /></code></p>
      <Act change={change} shown={shown} onAct={({ result, howToTry, newest }) =>
        void change.send<Preview[], StartPreview>(`${paths.phase(phase.id)}/preview`, { ...result, howToTry, ...(newest !== undefined && { newest }) }, {
          say: "It is starting", shows: paths.read.previews, focus: idOf(phase),
        })}>{again ? "Start it again" : "Start it"}</Act>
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
  const change = useChange(placeOf(phase));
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
  const change = useChange(placeOf(phase));
  const other = one.taskId === task.id ? task.phaseDetails.find((p) => p.id === one.phaseId)?.name : undefined;
  return (
    <>
      <p role="status">
        {one.state === "stopping" ? "Orchard is stopping a result of" : "Only one result can be open at a time, and now it is one of"}
        {" "}<a className="text-primary" href={href(["tasks", one.taskId], { phase: one.phaseId })}><Inert text={other ?? one.title} /></a> in {other === undefined ? <Inert text={one.project} /> : "this task"}.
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
