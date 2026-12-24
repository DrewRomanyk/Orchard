import { useRef, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { HowToTry, Phase, PhaseResult, Preview, StartPreview, StopPreview } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Output } from "../ui/parts.tsx";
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
  const { project } = view;
  const one = value?.[0];
  const busy = one !== undefined && goesOn(one);
  const own = one?.phaseId === phase.id && (busy || !result.decision) ? one : undefined;
  const earlier = own !== undefined && own.resultId !== result.id;
  if (!own && !(waits && project)) return null;
  if (!own && !project?.howToTry) {
    return (
      <p className="text-sm text-muted-foreground">
        To open the page of this project as a result changes it, name the program that serves it
        in <a className="text-primary" href={href(["projects", project!.id, "settings"])}>the settings of the project</a>.
      </p>
    );
  }
  return (
    <section aria-labelledby={idOf(phase)} className="grid grid-cols-[minmax(0,1fr)] gap-2.5 border-t border-border pt-3">
      <h5 id={idOf(phase)} tabIndex={-1} className="font-semibold">Try it yourself</h5>
      {own && <Own one={own} earlier={earlier} current={waits && !earlier} phase={phase} />}
      {!own && one && busy && <Elsewhere one={one} phase={phase} />}
      {waits && project?.howToTry && !busy && <Tap how={project.howToTry} newest={value && { id: one?.id }} result={result} phase={phase} again={own !== undefined && !earlier} />}
    </section>
  );
}

function Tap({ how, newest, result, phase, again }: { how: HowToTry; newest: { id: string | undefined } | undefined; result: PhaseResult; phase: Phase; again: boolean }) {
  const change = useChange(`phase ${phase.id}`);
  const shown = useShown(newest && { result: { resultId: result.id, commit: result.commit }, howToTry: how, newest: newest.id }, {
    result: (was, now) => `the result, from commit ${short(was.commit)} to ${short(now.commit)}`, howToTry: "the command that serves the page",
    // It says nothing about this result, and the Host starts no second one.
    newest: () => undefined,
  });
  return (
    <>
      <p>
        Orchard starts the project’s program from commit <code>{short(result.commit)}</code> and gives you a link.
        {" "}<b>This runs code that an agent wrote, on this computer.</b> It proves nothing and is no check.
      </p>
      <p className="text-sm text-muted-foreground">Runs <code><Inert text={joinCommand(how.command)} /></code></p>
      <Act change={change} shown={shown} onAct={({ result, howToTry, newest }) =>
        void change.send<Preview[], StartPreview>(`${paths.phase(phase.id)}/preview`, { ...result, howToTry, ...(newest !== undefined && { newest }) }, {
          say: "It is starting", shows: paths.read.previews, focus: idOf(phase),
        })}>{again ? "Try it again" : "Try it"}</Act>
    </>
  );
}

/** What is there only for a while. If the focus is in it when it goes, the heading gets it. */
function ForNow({ phase, children }: { phase: Phase; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useHandsOver(box, idOf(phase));
  return <div ref={box}>{children}</div>;
}

/** `current` says that this result still waits for the owner. Otherwise Orchard ends it at its next look. */
function Own({ one, earlier, current, phase }: { one: Preview; earlier: boolean; current: boolean; phase: Phase }) {
  const { online } = useStatus();
  const change = useChange(`phase ${phase.id}`);
  const { address, howToTry: { note } } = one;
  const state = current || !goesOn(one) ? one.state : "stopping";
  // Without Orchard nobody knows whose program answers there. After the tap on Stop the owner is done with it.
  const link = state === "open" && online && !change.busy ? address : undefined;
  return (
    <>
      <p role="status">
        {earlier && "This is about an earlier result of this phase. "}
        {state === "starting" ? <><b>It is not open yet.</b> The link appears here once Orchard is sure that this program answers, and no other one.</>
          : state === "open" ? <><b>It is open.</b> It ends when you stop it, decide about this result or stop Orchard, and after an hour.</>
          : state === "stopping" ? <b>It is being stopped.</b>
          : <><b>It ended.</b> {one.why && <Inert text={one.why} />}</>}
      </p>
      {link && (
        <ForNow phase={phase}>
          <p><a className="font-semibold text-primary" href={link} target="_blank" rel="noopener noreferrer">Open the page in a new tab</a></p>
          {note && <p><Inert text={note} /></p>}
        </ForNow>
      )}
      {(state === "starting" || state === "open") && <ForNow phase={phase}><Stop key={one.id} one={one} phase={phase} change={change}>Stop trying it</Stop></ForNow>}
      {state === "ended" && one.output && <Output key={one.id} text={one.output} state="fail" />}
    </>
  );
}

function Elsewhere({ one, phase }: { one: Preview; phase: Phase }) {
  const change = useChange(`phase ${phase.id}`);
  return (
    <>
      <p role="status">
        {one.state === "stopping" ? "Orchard is stopping a result of" : "Only one result can be open at a time, and now it is one of"}
        {" "}<a className="text-primary" href={href(["tasks", one.taskId], { phase: one.phaseId })}><Inert text={one.title} /></a> in <Inert text={one.project} />.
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
