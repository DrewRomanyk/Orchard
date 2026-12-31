import { useRef, useState } from "react";
import type { Account, Agent, Id, Task, SuggestedModel, PlannedAgent } from "../api/types.ts";
import { SearchMenu, SearchRows } from "../components/command.tsx";
import { Inert } from "../text/Text.tsx";
import { everyStep } from "../ui/optional.ts";
import { href } from "../ui/route.ts";
import { same } from "../ui/shown.ts";
import * as paths from "../api/paths.ts";
import { isGone, listed } from "../talk/models.ts";
import { useDraft, useReads } from "../ui/use.ts";
import { BeforeStart, NotListed } from "./AgentLine.tsx";
import { WAIT_FOR_NAME, takesChanged, useAllTakes, type Takes } from "./Asks.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { hasLimits } from "./whatIsLeft.ts";
import { PaidBy } from "./Paid.tsx";

interface Group { id: string; ids: Id[]; names: string[]; label: string }
interface Step { id: string; name: string; sharesAgent?: boolean; partOf?: string }
export interface PickedStep { phaseId: Id; takes: Takes; proposed: boolean; missing: boolean }
export type Choices = Record<string, Agent | null>;

interface Plan {
  steps: Step[];
  usual: Agent | undefined;
  suggestions: SuggestedModel[] | undefined;
  previous?: PlannedAgent[] | undefined;
  draft: Choices | undefined;
  set: (next: Choices) => void;
}

function conversations(steps: Step[]) {
  const groups = new Map<string, Group>();
  for (const step of steps) {
    const id = step.sharesAgent ? `phase ${step.partOf}` : `step ${step.id}`;
    const group = groups.get(id) ?? { id, ids: [], names: [], label: step.name };
    group.ids.push(step.id);
    group.names.push(step.name);
    if (group.ids.length > 1) group.label = step.partOf!;
    groups.set(id, group);
  }
  return [...groups.values()];
}

export function changedSteps(was: PickedStep[], now: PickedStep[]) {
  for (const { phaseId, takes, proposed } of now) {
    const before = was.find((one) => one.phaseId === phaseId);
    if (before?.takes.accountId && proposed && before.takes.accountId !== takes.accountId) return "the proposed account for a step";
    const why = takesChanged(before?.takes, takes);
    if (why) return why;
  }
  return undefined;
}

export function usePlans(plans: Plan[], accounts: Account[] | undefined) {
  const findModel = plans.some((p) => p.suggestions?.some((s) => s.accountId === undefined));
  const named = new Set(plans.flatMap((p) => [...p.suggestions ?? [], ...p.previous ?? [], ...Object.values(p.draft ?? {})].map((a) => a?.accountId)));
  const available = accounts?.filter((a) => (findModel || named.has(a.id)) && hasLimits(a) && !a.plugin
    && (a.available || a.limit !== undefined) && (a.signedIn !== undefined || a.runsAs !== undefined)) ?? [];
  const offers = useReads(available.map(({ id }) => paths.read.models(id)));
  const propose = (one: SuggestedModel, usual: Agent | undefined): Agent => {
    const asks = { model: one.model };
    if (one.accountId !== undefined) return { accountId: one.accountId, asks };
    const offering = available.filter((_, i) => listed(one.model, offers[i]?.value?.models));
    const preferred = offering.find((a) => a.id === usual?.accountId);
    const only = offering.length === 1 && offering[0]!.signedIn !== undefined && offers.every((list) => list.value) && !accounts?.some((a) => a.asking);
    return { accountId: preferred?.id ?? (only ? offering[0]!.id : ""), asks };
  };
  const rows = plans.map(({ steps, previous, suggestions, usual, draft, set }) => conversations(steps).map((group) => {
    const old = previous?.find((one) => group.ids.includes(one.phaseId));
    const suggested = suggestions?.filter((one) => group.names.includes(one.step));
    const one = suggested?.find((a) => a.accountId !== undefined) ?? suggested?.[0];
    const saved = old ? { accountId: old.accountId, ...(old.asks && { asks: old.asks }) } : one && propose(one, usual);
    const proposed = draft?.[group.id] === undefined;
    const choice = proposed ? same(saved, usual) ? null : saved : draft?.[group.id];
    const pick = (agent: Agent | null) => set({ ...draft, [group.id]: same(agent, usual) ? null : agent });
    return { ...group, choice, pick, proposed };
  }));
  const takes = useAllTakes(rows.flatMap((group) => group.map((row) => row.choice)), accounts);
  let index = 0;
  return rows.map((rows) => {
    const agents = rows.flatMap(({ ids, proposed }) => {
      const choice = takes[index++];
      if (!choice) return [];
      const list = offers[available.findIndex((one) => one.id === choice.accountId)]?.value;
      const missing = isGone(choice.asks?.model, list);
      return ids.map((phaseId) => ({ phaseId, takes: choice, proposed, missing }));
    });
    return { rows, agents };
  });
}

export function useStepAgents(task: Task, ids: Id[], usual: Agent | undefined, accounts: Account[] | undefined) {
  const [draft, set] = useDraft<Choices>(`steps ${task.id}`);
  const steps = everyStep(task).filter(({ id }) => ids.includes(id));
  const prior = task.startsItself;
  const suggestions = task.suggestedModels?.filter((one) => !steps.some((step) => step.name === one.step && prior?.phaseIds.includes(step.id)));
  return usePlans([{ steps, usual, suggestions, previous: prior?.agents, draft, set }], accounts)[0]!;
}

export function StepAgents({ of, accounts, usual, whyNot, inline = false }: {
  inline?: boolean;
  of: ReturnType<typeof useStepAgents>; accounts: Account[] | undefined; usual: Agent | undefined;
  whyNot: (account: Account) => string | undefined;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, show] = useState(false);
  const [editing, edit] = useState<string>();
  const { rows } = of;
  const left = rows.filter((row) => !row.choice && row.id !== editing);
  if (!accounts || (rows.length < 2 && !rows.some((row) => row.choice))) return null;
  return <div className={inline ? "contents" : "grid grid-cols-[minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[fit-content(35%)_minmax(0,1fr)]"}>
    {rows.map(({ id, ids, choice, label, pick }) => {
      if (!choice && id !== editing) return null;
      const account = accounts.find((one) => one.id === choice?.accountId);
      const choose = (next: Agent | null) => { pick(next); edit(undefined); };
      return <div key={id} className="contents">
        <span className="font-semibold"><Inert text={label} /><span className="max-sm:hidden">:</span></span>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <ModelPicker called={`Agent for ${label}`} accounts={accounts} chosen={choice ?? usual} onPick={choose} whyNot={whyNot} alone
            first={{ title: "Same as the task", chosen: !choice, onPick: () => choose(null) }} />
          {account && <PaidBy account={account} short className="text-sm text-muted-foreground" />}
        </div>
        {choice && !account && <p className="note col-span-full"><Inert text={choice.asks?.model ?? choice.accountId} /> · Choose an account.</p>}
        {account && whyNot(account) && <p className="note col-span-full"><Inert text={label} /> needs <Inert text={account.name} />. <Inert text={whyNot(account)!} /> <a href={href(["accounts"])}>Agents and plans</a></p>}
        {of.agents.some(({ phaseId, takes }) => takes.needsFullName && ids.includes(phaseId)) && <p className="note col-span-full">{WAIT_FOR_NAME}</p>}
        {account && <div className="col-span-full grid gap-1 empty:hidden"><NotListed account={account} asks={choice?.asks} alone /><BeforeStart account={account} alone short step={label} /></div>}
      </div>;
    })}
    {left.length > 0 && <>
      <button type="button" ref={button} className="link col-span-full justify-self-start text-sm touch:min-h-touch" onClick={() => show(true)}>Another agent for a step</button>
      <SearchMenu open={open} onOpenChange={show} title="Choose a step" button={button}>
        {() => <SearchRows title="Choose a step" placeholder="Search steps" empty="No matching step" groups={(query) => [{ items: left.filter(({ label }) => label.toLowerCase().includes(query.toLowerCase())) }]} onPick={({ id }) => { edit(id); show(false); }} />}
      </SearchMenu>
    </>}
  </div>;
}
