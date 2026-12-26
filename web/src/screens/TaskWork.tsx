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
      {/* What it wrote begins with the same, for whoever sees it. */}
      <h2 id={`work-${phase.id}`} tabIndex={-1} className="sr-only">
        <Inert text={account && !account.plugin ? toolWord[account.kind] : name} /> at work since <When at={run.startedAt} />
      </h2>
      <Unseen phase={phase} task={task} />
      {run.lastSign && <Silence of={name} lastSign={run.lastSign} />}
      <PhaseLog phase={phase} />
      <Decide here above={stopping && <StopNow phase={phase} task={task} cancel={() => { setStopping(false); focusOn(`work-${phase.id}`); }} />}>
        {!stopping && <div className="min-w-0 flex-1"><Note phase={phase} task={task} field><Button variant="outline" onClick={() => { setStopping(true); focusOn(`stop-${phase.id}`); }}>Stop</Button></Note></div>}
      </Decide>
    </section>
  );
}

/** How the worker of a phase that waits for something came to where it is. */
export function DidSoFar({ phase, open, alone }: { phase: Phase; open: boolean; alone: boolean }) {
  if (alone) return <section aria-labelledby="did" className="grid grid-cols-[minmax(0,1fr)] gap-3"><h2 id="did" tabIndex={-1} className="text-title font-semibold">What it did</h2><PhaseLog phase={phase} /></section>;
  // Why it failed stands there, so it is no more than a look away.
  const all = open || phase.run?.ending === "failed";
  return <More key={String(all)} title={<span id="did" tabIndex={-1}>What it did so far</span>} open={all}>{() => <PhaseLog phase={phase} />}</More>;
}
