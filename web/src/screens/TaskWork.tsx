import { useRef } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Phase, Task } from "../api/types.ts";
import { Square } from "../components/icons.tsx";
import { Decide } from "../frame/Bar.tsx";
import { Agent } from "../talk/Agent.tsx";
import { Field, READS, ROUND, SEND } from "../talk/Composer.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, More, OldWords, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";
import { accountName, toolWord } from "../ui/words.ts";
import { Silence } from "./Begin.tsx";
import { PhaseLog } from "./Shown.tsx";
import { useNote } from "./Note.tsx";
import { Unseen } from "./OutOfSight.tsx";
import type { TaskView } from "./Task.tsx";

/** What the worker does now, and the field that tells it something. */
export function Works({ phase, view }: { phase: Phase; view: TaskView }) {
  const run = phase.run!;
  const { task, accounts } = view;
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
      <PhaseLog phase={phase} named={account !== undefined} />
      <Decide here><Tell phase={phase} task={task} account={account} /></Decide>
    </section>
  );
}

const OTHER = "To take another agent, stop this one first.";

/** The same field as in a thread. Its agent is no choice: a conversation cannot go on in another tool. */
function Tell({ phase, task, account }: { phase: Phase; task: Task; account: Account | undefined }) {
  const { words, set, change, shown, send } = useNote(phase, task);
  const tap = useRef<HTMLButtonElement>(null);
  const id = `tell-${phase.id}`;
  const text = words.text.trim();
  return (
    <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1">
      <OldWords words={words} set={set} />
      <Field id={id} label="Tell the worker something" placeholder="Tell the worker something" busy={change.busy} tap={tap} written={{ text: words.text, told: undefined, set: (text = "") => set({ text }) }} tools={<>
        {account && <span title={OTHER} className="min-w-0 px-2"><Agent account={account} of={phase.run ?? {}} /><span className="sr-only">. {OTHER}</span></span>}
        {READS}
      </>}>
        {/* Whoever wrote something never finds Stop where Send was, also if their words are set aside or cannot go. */}
        {text || words.old ? <Act look="go" className={ROUND} button={tap} change={change} shown={shown} off={!text && "Use what you wrote again, or throw it away."} onAct={(was) => send(was, id)}>{SEND}</Act> : <Stop phase={phase} task={task} />}
      </Field>
    </div>
  );
}

/** One tap, as in the other conversations. The menu of the task says more and asks once more. */
function Stop({ phase, task }: { phase: Phase; task: Task }) {
  const change = useChange(`phase ${phase.id}`);
  const { generation, accountId } = phase.run!;
  const shown = useShown({ run: { generation, accountId } }, { run: "which worker this is" });
  return (
    <Act look="go" className={ROUND} title={phase.save ? "Stop. Everything up to its last save is kept" : "Stop. It has not saved anything yet"} change={change} shown={shown} onAct={(was) =>
      void change.send(`${paths.phase(phase.id)}/stop`, { generation: was.run.generation }, { say: `${phase.name} was stopped`, shows: paths.read.task(task.id), focus: `phase-${phase.id}` })}>
      <Square className="fill-current" /><span className="sr-only">Stop</span>
    </Act>
  );
}

/** How the worker of a phase that waits for something came to where it is. */
export function DidSoFar({ phase, open, alone, named }: { phase: Phase; open: boolean; alone: boolean; named: boolean }) {
  if (alone) return <section aria-labelledby="did" className="grid grid-cols-[minmax(0,1fr)] gap-3"><h2 id="did" tabIndex={-1} className="text-title font-semibold">What it did</h2><PhaseLog phase={phase} named={named} /></section>;
  // Why it failed stands there, so it is no more than a look away.
  const all = open || phase.run?.ending === "failed";
  return <More key={String(all)} title={<span id="did" tabIndex={-1}>What it did so far</span>} open={all}>{() => <PhaseLog phase={phase} named={named} />}</More>;
}
