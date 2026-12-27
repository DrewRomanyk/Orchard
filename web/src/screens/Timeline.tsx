import { cn } from "cn";
import type { Account, Phase, Task, Thread } from "../api/types.ts";
import * as paths from "../api/paths.ts";
import { ChevronRight, Talk } from "../components/icons.tsx";
import { Glyph } from "../frame/Glyph.tsx";
import { PanelLink } from "../frame/SidePanel.tsx";
import { phaseEdge, phaseInk, type State } from "../frame/state.ts";
import { Agent } from "../talk/Agent.tsx";
import { Inert } from "../text/Text.tsx";
import { asksAt, type PhaseStep, type TaskPhase } from "../ui/phases.ts";
import { opensElsewhere } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { accountName, isRunning, stateWord } from "../ui/words.ts";
import { panelOf } from "./Shown.tsx";
import { useStanding } from "./TaskHead.tsx";

/** What a step or a phase is at. Only the inbox says that it needs the owner, and the step says all the rest. */
type At = { is: PhaseStep["is"] | "needs"; state: State | undefined };

function atOf({ key, is, phase }: PhaseStep, asks: Map<string, State>, standing: State | undefined): At {
  const needs = asks.get(key);
  if (needs) return { is: "needs", state: needs };
  if (is !== "now") return { is, state: is === "past" ? "done" : is === "left" ? "dropped" : undefined };
  if (phase) return { is, state: isRunning(phase) ? "working" : "waiting" };
  return { is, state: standing === "on_its_way" ? "on_its_way" : "waiting" };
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
  if (all.some(({ state }) => state === "working")) return "Working";
  return all.some(({ is }) => is === "now") ? "Waiting" : undefined;
}

/** So many phases stand side by side. More of them would leave no room for the words, so they wrap. */
const ABREAST = 4;

/** The phases that the task has, each with its steps, so that one look says where it stands. Nothing here has to be opened. */
export function Timeline({ task, phases, accounts, parts }: { task: Task; phases: TaskPhase[]; accounts: Account[] | undefined; parts: Record<TaskPhase["part"], { to: string; lead: () => void }> }) {
  const now = useStanding(task);
  const asks = new Map<string, State>();
  for (const item of now?.about.filter(({ section }) => section === "needs_you") ?? []) {
    const key = asksAt(task, item);
    if (key !== undefined && !asks.has(key)) asks.set(key, item.kind as State);
  }
  const lastWork = phases.findLast(({ part }) => part === "build")?.key;
  return (
    <ol aria-label="The way of this task" className={cn("grid list-none grid-cols-[minmax(0,1fr)] gap-3", phases.length > ABREAST ? "@2xl:grid-cols-3" : "@2xl:auto-cols-fr @2xl:grid-flow-col @2xl:grid-cols-none")}>
      {phases.map(({ key, part, word, steps, talk }) => {
        const all = steps.map((step) => ({ step, at: task.stage === "dropped" && step.is === "now" ? { is: "left", state: "dropped" } as const : atOf(step, asks, now?.state) }));
        // Something in the inbox can be about a flag or a pull request itself, and not about one of these steps.
        const about = { design: undefined, build: key === lastWork ? "pull-request" : undefined, rollout: "rollout" }[part];
        const own = about !== undefined && !steps.some((step) => step.key === about) ? asks.get(about) : undefined;
        const says = wordOf([...all, ...(own ? [{ at: { is: "needs", state: own } } as const] : [])]);
        return (
          <li key={key} className={cn("flex min-w-0 flex-col gap-1.5 rounded-lg border bg-background px-3.5 pt-2.5 pb-3", says ? phaseEdge[says] ?? "border-border" : "border-border")}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="min-w-0 text-base font-semibold">
                <a href={parts[part].to} onClick={(event) => {
                  if (opensElsewhere(event)) return;
                  event.preventDefault();
                  parts[part].lead();
                }} className="text-foreground no-underline hover:underline touch:flex touch:min-h-touch touch:items-center"><Inert text={word} /></a>
              </h2>
              {says && <span className={cn("shrink-0 text-sm font-semibold", phaseInk[says] ?? "text-muted-foreground")}>{says}</span>}
            </div>
            <ol aria-label={`Steps of ${word}`} className="flex list-none flex-wrap gap-x-4 gap-y-0.5 text-sm @2xl:grid @2xl:grid-cols-[minmax(0,1fr)]">
              {all.map(({ step, at }) => <Step key={step.key} step={step} at={at} />)}
            </ol>
            {part === "design" && task.cameFrom && <FromThread task={task} accounts={accounts} />}
            {talk && <ToTalk phase={talk} accounts={accounts} />}
          </li>
        );
      })}
    </ol>
  );
}

function Step({ step: { word, says, is: own }, at: { is, state } }: { step: PhaseStep; at: At }) {
  const end = is === "needs" ? stateWord[state as keyof typeof stateWord] : is === "left" ? own === "left" && says || "Left out" : says;
  return (
    <li aria-current={is === "now" || is === "needs" ? "step" : undefined} className={cn("flex min-h-6 max-w-full items-center gap-2", is === "later" && "text-muted-foreground")}>
      {state && !(is === "later") ? <Glyph state={state} /> : <span aria-hidden="true" className="m-0.25 size-3.5 shrink-0 rounded-full border-[1.5px] border-border" />}
      <span className={cn("min-w-0 flex-1 truncate", (is === "now" || is === "needs") && "font-semibold")}><Inert text={word} /></span>
      {end !== undefined && <span className={cn("max-w-3/5 shrink-0 truncate", is === "needs" ? cn("font-semibold", phaseInk["Needs you"]) : "text-muted-foreground")}><Inert text={end} /></span>}
      <span className="sr-only">, {SAYS[is]}</span>
    </li>
  );
}

const STRIP = "mt-auto flex min-h-8.5 flex-wrap items-center justify-between gap-x-2 rounded-md border border-border bg-background px-2.5 py-1 text-sm text-foreground no-underline hover:bg-hover aria-[current=true]:border-primary aria-[current=true]:bg-accent touch:min-h-touch";

/** Leads to the one conversation of a phase, with the agent that it is with. */
function ToTalk({ phase, accounts }: { phase: Phase; accounts: Account[] | undefined }) {
  const run = phase.run!;
  const account = accounts?.find(({ id }) => id === run.accountId);
  return (
    <PanelLink panel={panelOf("talk", phase)} className={STRIP}>
      <span className="flex max-w-full min-w-0 items-center gap-2">
        <span className="min-w-0 truncate font-semibold [&_*]:whitespace-nowrap">{account ? <Agent account={account} of={run} /> : <Inert text={accountName(accounts, run.accountId)} />}</span>
        {isRunning(phase) && <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-working" />}
      </span>
      <End>Conversation</End>
    </PanelLink>
  );
}

function FromThread({ task, accounts }: { task: Task; accounts: Account[] | undefined }) {
  const { threadId, begins } = task.cameFrom!;
  const run = useRead(paths.read.threads).value?.find(({ id }: Thread) => id === threadId)?.run;
  const account = accounts?.find(({ id }) => id === run?.accountId);
  return (
    <PanelLink panel={`thread.${threadId}`} title={begins} className={STRIP}>
      <span className="max-w-full min-w-0 truncate font-semibold [&_*]:whitespace-nowrap">{account ? <Agent account={account} of={run} /> : <Inert text={begins} />}</span>
      <End>Thread</End>
    </PanelLink>
  );
}

const End = ({ children }: { children: string }) => <span className="flex min-w-0 items-center gap-1 text-muted-foreground"><Talk className="size-3.5 shrink-0" /><span className="truncate">{children}</span><ChevronRight className="size-3.5 shrink-0" /></span>;
