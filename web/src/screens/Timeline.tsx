import type { ReactNode } from "react";
import { cn } from "cn";
import type { Account, Phase, Task } from "../api/types.ts";
import * as paths from "../api/paths.ts";
import { ChevronRight, Talk } from "../components/icons.tsx";
import { Glyph } from "../frame/Glyph.tsx";
import { PanelLink } from "../frame/SidePanel.tsx";
import { GROUPS, groupOf, phaseEdge, phaseInk, type State } from "../frame/state.ts";
import { modelName } from "../talk/models.ts";
import { Agent } from "../talk/Agent.tsx";
import { Inert } from "../text/Text.tsx";
import { wholeOf, type OneChange } from "../ui/changes.ts";
import { agentFor, asksAt, type PhaseStep, type TaskPhase } from "../ui/phases.ts";
import { opensElsewhere } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { accountName, isRunning, stateWord } from "../ui/words.ts";
import { Paid } from "./Paid.tsx";
import { PhaseCard, PhaseCards, StepLine } from "./PhaseCards.tsx";
import { RowLink } from "./RowLink.tsx";
import { panelOf } from "./Shown.tsx";
import { useStanding } from "./TaskHead.tsx";

/** What a step or a phase is at. Only the inbox says that it needs the owner, and the step says all the rest. */
type At = { is: PhaseStep["is"] | "needs"; state: State | undefined; works?: boolean };
type Standing = ReturnType<typeof useStanding>;

function atOf({ key, is, phase, opens }: PhaseStep, asks: Map<string, State>, standing: Standing): At {
  const needs = asks.get(key);
  if (needs) return { is: "needs", state: needs };
  if (is !== "now") return { is, state: is === "past" ? "done" : is === "left" ? "dropped" : undefined };
  const works = standing !== undefined && groupOf(standing.state, standing.about) === "working";
  if (phase) return { is, state: isRunning(phase) || works && standing.state === "working" ? "working" : "waiting", works };
  if (opens !== undefined) return { is, state: opens ? "working" : "waiting", works: opens };
  return { is, state: standing?.state === "on_its_way" ? "on_its_way" : "waiting", works };
}

const SAYS: Record<At["is"], string> = { past: "done", now: "now", later: "later", left: "left out", needs: "needs you" };

/** The word at the end of a phase. Nothing for one that did not begin. */
function wordOf(steps: { at: At; step?: PhaseStep }[]): string | undefined {
  const all = steps.map(({ at }) => at);
  if (all.some(({ is }) => is === "needs")) return "Needs you";
  // The owner can go on without steps of the workflow, also the last ones of a phase. Without what ends the work, or with a
  // flag that is gone, nothing ended well.
  const isOver = ({ step }: { step?: PhaseStep }) => step?.is === "past" || step?.is === "left" && step.phase !== undefined;
  if (steps.every(isOver) && steps.some(({ step }) => step?.is === "past")) return "Done";
  // In the words of every list of work.
  if (all.some(({ state, works }) => state === "working" || works)) return GROUPS.working;
  return all.some(({ is }) => is === "now") ? GROUPS.waiting : undefined;
}

/** The phases that the task has, each with its steps, so that one look says where it stands. Nothing here has to be opened. */
export function Timeline({ task, phases, accounts, parts }: { task: OneChange; phases: TaskPhase[]; accounts: Account[] | undefined; parts: Record<TaskPhase["part"], { to: string; lead: () => void }> }) {
  const now = useStanding(task);
  const agentLine = (step: PhaseStep) => {
    const phase = step.phase;
    const approved = task.startsItself;
    if (!phase || !approved?.agents) return null;
    const planned = approved.holds && approved.phaseIds.includes(phase.id)
      ? agentFor(approved, phase.id) : undefined;
    const choice = planned ?? phase.run;
    if (!choice) return null;
    const model = planned ? planned.asks?.model : phase.run?.models?.findLast((one) => one.answered)?.name;
    const account = accounts?.find((a) => a.id === choice.accountId);
    return <span className="max-w-3/5 text-right text-muted-foreground">
      <Inert text={accountName(accounts, choice.accountId)} />{model && <>, <Inert text={modelName(model)} /></>}{planned && account && <Paid account={account} />}
    </span>;
  };
  const asks = new Map<string, State>();
  for (const item of now?.about.filter(({ section }) => section === "needs_you") ?? []) {
    const key = asksAt(task, item);
    if (key !== undefined && !asks.has(key)) asks.set(key, item.kind as State);
  }
  const cards = (
    <PhaseCards label="The way of this task" count={phases.length}>
      {phases.map(({ key, part, word, steps, talk }) => {
        const all = steps.map((step) => ({ step, at: task.stage === "dropped" && step.is === "now" ? { is: "left", state: "dropped" } as const : atOf(step, asks, now) }));
        // Something in the inbox can be about a flag or a pull request itself, and not about one of these steps.
        const pull = steps.some((step) => step.key === "ok") && !steps.some((step) => step.key === "pull-request") ? asks.get("pull-request") : undefined;
        const own = part === "rollout" ? asks.get("rollout") ?? pull : pull;
        const says = wordOf([...all, ...(own ? [{ at: { is: "needs", state: own } } as const] : [])]);
        return (
          <PhaseCard key={key} word={word} edge={says && phaseEdge[says]} steps={all.map(({ step, at }) => <Step key={step.key} step={step} at={at} agent={agentLine(step)} />)} head={<>
            <h2 className="min-w-0 text-base font-semibold">
              <a href={parts[part].to} onClick={(event) => {
                if (opensElsewhere(event)) return;
                event.preventDefault();
                parts[part].lead();
              }} className="text-foreground no-underline hover:underline touch:flex touch:min-h-touch touch:items-center"><Inert text={word} /></a>
            </h2>
            {says && <span className={cn("shrink-0 text-sm font-semibold", phaseInk[says] ?? "text-muted-foreground")}>{says}</span>}
          </>}>
            {part === "design" && task.cameFrom && <FromThread task={task} accounts={accounts} />}
            {talk && <ToTalk phase={talk} accounts={accounts} />}
          </PhaseCard>
        );
      })}
    </PhaseCards>
  );
  if (!task.change) return cards;
  const { changes, changesMerged } = wholeOf(task);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <p className="text-sm text-muted-foreground">{task.change.out ? "Not in the design any more" : `Change ${changes!.findIndex(({ id }) => id === task.change!.id) + 1} of ${changesMerged?.of ?? changes!.length}`}: <span className="text-foreground"><Inert text={task.change.title} /></span></p>
      {cards}
    </div>
  );
}

function Step({ agent, step: { word, says, is: own }, at: { is, state } }: { step: PhaseStep; at: At; agent: ReactNode }) {
  const end = is === "needs" ? stateWord[state as keyof typeof stateWord] : is === "left" ? own === "left" && says || "Left out" : says;
  return (
    <StepLine word={word} mark={state && is !== "later" && <Glyph state={state} />} now={is === "now" || is === "needs"} later={is === "later"} end={end} urgent={is === "needs" && phaseInk["Needs you"]}>
      {agent}
      <span className="sr-only">, {SAYS[is]}</span>
    </StepLine>
  );
}

const STRIP = "mt-auto flex min-h-8.5 flex-wrap items-center justify-between gap-x-2 rounded-md border border-border bg-background px-2.5 py-1 text-sm text-foreground no-underline hover:bg-hover aria-[current=true]:border-primary aria-[current=true]:bg-accent touch:min-h-touch";

/** Leads to the one thread of a phase, with the agent that it is with. */
function ToTalk({ phase, accounts }: { phase: Phase; accounts: Account[] | undefined }) {
  const run = phase.run!;
  const account = accounts?.find(({ id }) => id === run.accountId);
  return (
    <PanelLink panel={panelOf("talk", phase)} className={STRIP}>
      <span className="flex max-w-full min-w-0 items-center gap-2">
        <span className="min-w-0 truncate font-semibold [&_*]:whitespace-nowrap">{account ? <Agent account={account} of={run} /> : <Inert text={accountName(accounts, run.accountId)} />}</span>
        {isRunning(phase) && <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-working" />}
      </span>
      <End>Thread</End>
    </PanelLink>
  );
}

function FromThread({ task, accounts }: { task: Task; accounts: Account[] | undefined }) {
  const { threadId, begins } = task.cameFrom!;
  const thread = useRead(paths.read.threads).value?.find(({ id }) => id === threadId);
  const run = thread?.run;
  const account = accounts?.find(({ id }) => id === run?.accountId);
  return (
    <div className="mt-auto flex items-center gap-1">
      <RowLink of={thread} panel={`thread.${threadId}`} title={begins} className={cn(STRIP, "mt-0 min-w-0 flex-1")}>
        <span className="max-w-full min-w-0 truncate font-semibold [&_*]:whitespace-nowrap">{account ? <Agent account={account} of={run} /> : <Inert text={begins} />}</span>
        <End>Thread</End>
      </RowLink>
    </div>
  );
}

const End = ({ children }: { children: string }) => <span className="flex min-w-0 items-center gap-1 text-muted-foreground"><Talk className="size-3.5 shrink-0" /><span className="truncate">{children}</span><ChevronRight className="size-3.5 shrink-0" /></span>;
