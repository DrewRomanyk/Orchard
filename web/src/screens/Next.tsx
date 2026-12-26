import type { Phase, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Inert } from "../text/Text.tsx";
import { isFinished } from "../ui/words.ts";

/** The next step is to start a worker or to go on with another one. */
export const begins = (phase: Phase) => ["ready", "stopped", "continue"].includes(phase.status);

/** Where the next step of a phase is: the card that starts it, or else its place in the row of phases. */
export const stepOf = (phase: Phase) => `${begins(phase) ? "begin" : "phase"}-${phase.id}`;

/** What is still to do first. */
export const nextOf = (task: Task) => (task.stage === "dropped" ? undefined : task.phaseDetails.find((p) => !isFinished(p)));

/** Why the card of a phase that could begin still says that it is not possible yet. */
const heldBy = (phase: Phase) => (begins(phase) ? phase.handoffBlocked ?? (phase.baseCommit ? undefined : phase.baseProblem) : undefined);

function How({ phase, task }: { phase: Phase; task: Task }) {
  const itself = task.startsItself;
  const why = heldBy(phase);
  const held = why !== undefined && <><Inert text={phase.name} /> cannot {phase.run ? "continue" : "start"} yet: <Inert text={why} /></>;
  if (!phase.run && itself?.holds && itself.phaseIds.includes(phase.id)) {
    return itself.stuck ? <><Inert text={phase.name} /> could not start by itself yet: <Inert text={itself.stuck} /></> : <><Inert text={itself.says} />{held && <> {held}</>}</>;
  }
  if (phase.goesOn?.holds) return phase.goesOn.stuck ? <><Inert text={phase.name} /> could not go on yet: <Inert text={phase.goesOn.stuck} /></> : <Inert text={phase.goesOn.says} />;
  if (held) return held;
  if (phase.status === "blocked") return phase.blockedBy === undefined ? <><Inert text={phase.name} /> has to wait.</> : <Inert text={phase.blockedBy} />;
  return (
    <>
      <Inert text={phase.name} /> {phase.status === "ready" ? "is ready to start."
        : begins(phase) ? "is ready to continue."
        : phase.status === "working" ? "is being worked on."
        : phase.status === "asks" ? "has a question." : "has a result."}
    </>
  );
}

/** Leads from a decision to what comes after it. It starts nothing. */
export function Next({ id, task, phase, done, open }: { id: string; task: Task; phase: Phase; done?: string; open: (phase: Phase) => void }) {
  return (
    <div id={id} tabIndex={-1} className="note grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
      <p>{done && <><b>{done}</b> </>}<How phase={phase} task={task} /></p>
      <Button variant={begins(phase) && heldBy(phase) === undefined ? "default" : "outline"} className="max-w-full" onClick={() => open(phase)}><span>Go to <Inert text={phase.name} /></span></Button>
    </div>
  );
}
