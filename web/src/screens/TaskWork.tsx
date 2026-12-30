import { useRef } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Phase, Task } from "../api/types.ts";
import { cn } from "cn";
import { buttonVariants } from "../components/button.tsx";
import { Square } from "../components/icons.tsx";
import { Decide } from "../frame/Bar.tsx";
import { Agent, useAgentSays } from "../talk/Agent.tsx";
import { Field, ROUND } from "../talk/Composer.tsx";
import { useIsLate } from "../talk/Own.tsx";
import { isWaiting } from "../talk/steps.ts";
import { Tray } from "../talk/Tray.tsx";
import { againOf, halfOf, keyOf, useWays, wayOf } from "../talk/Ways.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, OldWords, When } from "../ui/parts.tsx";
import { isReviewer } from "../ui/phases.ts";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";
import { accountName, isGoingOn, isRunning, toolWord } from "../ui/words.ts";
import { Silence } from "./Begin.tsx";
import { notesOf, notesTo, PhaseLog, ToMade } from "./Shown.tsx";
import { terms, whoGets } from "./facts.ts";
import { useNote } from "./Note.tsx";
import { Unseen } from "./OutOfSight.tsx";
import type { TaskView } from "./Task.tsx";

/** Who works on the task now, and what is odd about it. What it does stands in its conversation. */
export function AtWork({ phase, view: { task, accounts } }: { phase: Phase; view: Pick<TaskView, "task" | "accounts"> }) {
  const run = phase.run!;
  const account = accounts?.find((one) => one.id === run.accountId);
  const name = accountName(accounts, run.accountId);
  return (
    <section aria-labelledby={`work-${phase.id}`} className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <div className="flex items-center justify-between gap-3">
        <h2 id={`work-${phase.id}`} tabIndex={-1} className="min-w-0 text-base font-normal">
          <Inert text={account && !account.plugin ? toolWord[account.kind] : name} /> at work on <Inert text={phase.name} /> since <When at={run.startedAt} />
        </h2>
        {/* The conversation has it for every other worker. This page does not offer that of a reviewer. */}
        {isReviewer(task, phase) && <Stop phase={phase} task={task} word />}
      </div>
      <Unseen phase={phase} task={task} />
      {run.lastSign && <Silence of={name} lastSign={run.lastSign} />}
    </section>
  );
}

/** The conversation of one step, and while it works the field that tells its agent something. Other steps of the same phase stand above it. */
export function TalkOf({ phase, task, accounts }: { phase: Phase; task: Task; accounts: Account[] | undefined }) {
  // Until an interrupted agent has really ended, there is nobody to tell anything.
  const working = isRunning(phase) && !isGoingOn(phase.run) && task.stage !== "dropped";
  const others = task.phaseDetails.filter((one) => one.run && !isReviewer(task, one));
  const account = accounts?.find(({ id }) => id === phase.run?.accountId);
  const [rewords, notes] = [notesOf(phase, task), notesTo(phase)];
  // Once nobody gets them any more, they are only part of what was said.
  const trayed = phase.run !== undefined && !rewords.over && task.stage !== "dropped";
  const waiting = notes.filter(isWaiting);
  const isLate = useIsLate(rewords, notes);
  const ends = isGoingOn(phase.run) && task.stage !== "dropped";
  return (
    <>
      <h2 id="talk" tabIndex={-1} className="sr-only">What the worker did</h2>
      {others.length > 1 && (
        <nav aria-label="Steps with a thread" className="flex flex-wrap gap-2">
          {others.map((one) => <ToMade key={one.id} what="talk" phase={one} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "text-foreground no-underline aria-[current=true]:bg-accent touch:min-h-touch")}><Inert text={one.name} /></ToMade>)}
        </nav>
      )}
      {phase.run ? <PhaseLog phase={phase} task={task} named={working && account !== undefined} trayed={trayed} /> : <p>Nobody has worked on this yet.</p>}
      {(working || ends || trayed && (waiting.length > 0 || isLate)) && <Decide above={trayed && <Tray to={{ atWork: working, run: phase.run, rewords }} all={notes} waiting={waiting} account={account} />}>{working ? <Tell phase={phase} task={task} account={account} /> : ends && <Stop phase={phase} task={task} word />}</Decide>}
    </>
  );
}

const OTHER = "To take another agent, stop this one first.";

/** The same field as in a thread. Its agent is no choice: a conversation cannot go on in another tool. */
function Tell({ phase, task, account }: { phase: Phase; task: Task; account: Account | undefined }) {
  const { words, set, change, shown, send, again, waits } = useNote(phase, task);
  const tap = useRef<HTMLButtonElement>(null);
  const id = `tell-${phase.id}`;
  const text = words.text.trim();
  const agent = { of: phase.run ?? {} };
  const { says } = useAgentSays(account, agent);
  const ways = useWays(id, tap, account, `${phase.id} ${phase.run?.generation}`, words.text);
  // One from before this agent began waits for it like any other note.
  const was = again && (wayOf(again) ?? "queue");
  return (
    <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1">
      <OldWords words={words} set={set} />
      <Field id={id} label="Tell the worker something" placeholder="Tell the worker something" busy={change.busy} tap={tap} written={{ text: words.text, told: undefined, set: (text = "") => set({ text }) }} ways={was ? ways.again(was) : ways}
        tools={account && <span title={OTHER} className="min-w-0 px-2"><Agent account={account} {...agent} /><span className="sr-only">. {OTHER}</span></span>}>
        <Stop phase={phase} task={task} />
        <Act {...(was ? againOf(was, ways) : halfOf(ways)!)} button={tap} who={whoGets(account && terms(account), says, keyOf(ways))} change={change} shown={shown} hush={!words.old} onAct={(was) => {
          const way = again ? "queue" : ways.take();
          if (way) void send(was, { focus: [id, "talk"], interrupts: way === "interrupt" });
        }} off={text ? waits : words.old ? "Use what you wrote again, or throw it away." : "Write your message first."} />
      </Field>
    </div>
  );
}

/** One tap, as in the other conversations. The menu of the task says more and asks once more. On the page it is a quiet `word`. */
export function Stop({ phase, task, word = false }: { phase: Phase; task: Task; word?: boolean }) {
  const change = useChange(`phase ${phase.id}`);
  const { generation, accountId } = phase.run!;
  const shown = useShown({ run: { generation, accountId } }, { run: "which worker this is" });
  return (
    <Act {...(word ? { size: "sm" } : { className: ROUND, hush: "all" })} title={phase.save ? "Stop. Everything up to its last save is kept" : "Stop. It has not saved anything yet"} change={change} shown={shown} onAct={(was) =>
      void change.send(`${paths.phase(phase.id)}/stop`, { generation: was.run.generation }, { say: `${phase.name} was stopped`, shows: paths.read.task(task.id), focus: ["talk", "title"] })}>
      <Square className="fill-current" /><span className={word ? "" : "sr-only"}>Stop</span>
    </Act>
  );
}
