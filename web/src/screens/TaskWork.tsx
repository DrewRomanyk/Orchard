import { useState } from "react";
import type { Phase } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Decide } from "../frame/Bar.tsx";
import { Inert } from "../text/Text.tsx";
import { More, When } from "../ui/parts.tsx";
import { focusOn } from "../ui/use.ts";
import { accountName, toolWord } from "../ui/words.ts";
import { Silence, StopNow } from "./Begin.tsx";
import { PhaseLog } from "./Shown.tsx";
import { Note } from "./Note.tsx";
import { Unseen } from "./OutOfSight.tsx";
import type { TaskView } from "./Task.tsx";

/** What the worker does now, and the field that tells it something. */
export function Works({ phase, view }: { phase: Phase; view: TaskView }) {
  const run = phase.run!;
  const { task, accounts } = view;
  const [stopping, setStopping] = useState(false);
  const account = accounts?.find((one) => one.id === run.accountId);
  const name = accountName(accounts, run.accountId);
  return (
    <section aria-labelledby={`work-${phase.id}`} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <h2 id={`work-${phase.id}`} tabIndex={-1} className="flex flex-wrap items-baseline gap-x-2 text-base font-semibold">
        <Inert text={account && !account.plugin ? toolWord[account.kind] : name} /> <span className="text-sm font-normal text-muted-foreground">at work since <When at={run.startedAt} /></span>
      </h2>
      <Unseen phase={phase} task={task} />
      {run.lastSign && <Silence of={name} lastSign={run.lastSign} />}
      <PhaseLog phase={phase} />
      <Decide above={stopping && <StopNow phase={phase} task={task} cancel={() => { setStopping(false); focusOn(`work-${phase.id}`); }} />}>
        {!stopping && <Tell phase={phase} view={view} stop={() => { setStopping(true); focusOn(`stop-${phase.id}`); }} />}
      </Decide>
    </section>
  );
}

function Tell({ phase, view, stop }: { phase: Phase; view: TaskView; stop: () => void }) {
  return (
    <div className="grid flex-1 grid-cols-[minmax(0,1fr)] gap-2">
      <Note phase={phase} task={view.task} field />
      <Button variant="outline" className="justify-self-end" onClick={stop}>Stop this worker</Button>
    </div>
  );
}

/** How the worker of a phase that waits for something came to where it is. */
export function DidSoFar({ phase, open, alone }: { phase: Phase; open: boolean; alone: boolean }) {
  if (alone) return <section aria-labelledby="did" className="grid grid-cols-[minmax(0,1fr)] gap-3"><h2 id="did" tabIndex={-1} className="text-title font-semibold">What it did</h2><PhaseLog phase={phase} /></section>;
  return <More key={String(open)} title={<span id="did" tabIndex={-1}>What it did so far</span>} open={open}>{() => <PhaseLog phase={phase} />}</More>;
}
