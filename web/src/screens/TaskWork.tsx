import { useRef } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Phase, Task } from "../api/types.ts";
import { cn } from "cn";
import { buttonVariants } from "../components/button.tsx";
import { Square } from "../components/icons.tsx";
import { Decide } from "../frame/Bar.tsx";
import { Agent, useAgentSays } from "../talk/Agent.tsx";
import { Field, ROUND, SEND } from "../talk/Composer.tsx";
import { useWays } from "../talk/Ways.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, OldWords, When } from "../ui/parts.tsx";
import { isReviewer } from "../ui/phases.ts";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";
import { accountName, isGoingOn, isRunning, toolWord } from "../ui/words.ts";
import { Silence } from "./Begin.tsx";
import { PhaseLog, ToMade } from "./Shown.tsx";
import { terms, whoGets } from "./facts.ts";
import { noteKey, useNote } from "./Note.tsx";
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
  return (
    <>
      <h2 id="talk" tabIndex={-1} className="sr-only">What the worker did</h2>
      {others.length > 1 && (
        <nav aria-label="Steps with a thread" className="flex flex-wrap gap-2">
          {others.map((one) => <ToMade key={one.id} what="talk" phase={one} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "text-foreground no-underline aria-[current=true]:bg-accent touch:min-h-touch")}><Inert text={one.name} /></ToMade>)}
        </nav>
      )}
      {phase.run ? <PhaseLog phase={phase} task={task} named={working && account !== undefined} /> : <p>Nobody has worked on this yet.</p>}
      {working && <Decide><Tell phase={phase} task={task} account={account} /></Decide>}
      {isGoingOn(phase.run) && task.stage !== "dropped" && <Decide><Stop phase={phase} task={task} word /></Decide>}
    </>
  );
}

const OTHER = "To take another agent, stop this one first.";

/** The same field as in a thread. Its agent is no choice: a conversation cannot go on in another tool. */
function Tell({ phase, task, account }: { phase: Phase; task: Task; account: Account | undefined }) {
  const { words, set, change, shown, send, again } = useNote(phase, task);
  const tap = useRef<HTMLButtonElement>(null);
  const id = `tell-${phase.id}`;
  const text = words.text.trim();
  const agent = { of: phase.run ?? {} };
  const { says } = useAgentSays(account, agent);
  const { off, ways, interrupts } = useWays(noteKey(phase), account, true, `${phase.id} ${phase.run?.generation}`, text !== "");
  return (
    <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1">
      <OldWords words={words} set={set} />
      <Field id={id} label="Tell the worker something" placeholder="Tell the worker something" busy={change.busy} tap={tap} written={{ text: words.text, told: undefined, set: (text = "") => set({ text }) }} ways={!again && ways}
        tools={account && <span title={OTHER} className="min-w-0 px-2"><Agent account={account} {...agent} /><span className="sr-only">. {OTHER}</span></span>}>
        <Stop phase={phase} task={task} />
        <Act look="go" className={ROUND} button={tap} who={whoGets(account && terms(account), says)} change={change} shown={shown} hush={!words.old} onAct={(was) => send(was, { focus: [id, "talk"], interrupts })}
          off={text ? (again ? undefined : off) : words.old ? "Use what you wrote again, or throw it away." : "Write your message first."}>{SEND}</Act>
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
