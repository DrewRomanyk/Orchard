import { useRef, useState } from "react";
import type { Account, Agent, Id, Task, SuggestedModel, PlannedAgent, StepChoice, StepPlan } from "../api/types.ts";
import { SearchMenu, SearchRows } from "../components/command.tsx";
import { Inert } from "../text/Text.tsx";
import { everyStep } from "../ui/optional.ts";
import { href } from "../ui/route.ts";
import { same } from "../ui/shown.ts";
import * as paths from "../api/paths.ts";
import { useDraft, useReads } from "../ui/use.ts";
import { BeforeStart, NotListed } from "./AgentLine.tsx";
import { WAIT_FOR_NAME, takesChanged, type Takes } from "./Asks.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { PaidBy } from "./Paid.tsx";

interface Group { id: string; ids: Id[]; names: string[]; label: string }
interface Step { id: string; name: string; sharesAgent?: boolean; partOf?: string }
export interface PickedStep { phaseId: Id; takes: Takes; requested: Agent; missing: boolean; input: StepChoice; plan?: StepPlan; exception: boolean }
export type Choices = Record<string, Agent | null>;

interface Plan {
  projectId?: Id | undefined;
  sameModel?: Id | undefined;
  picked?: boolean;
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
    const id = step.sharesAgent ? `phase ${step.partOf}` : `step ${step.name}`;
    const group = groups.get(id) ?? { id: step.sharesAgent ? id : `step ${step.id}`, ids: [], names: [], label: step.name };
    group.ids.push(step.id);
    if (!group.names.includes(step.name)) group.names.push(step.name);
    if (group.names.length > 1) group.label = step.partOf!;
    groups.set(id, group);
  }
  return [...groups.values()];
}

export function changedSteps(was: PickedStep[], now: PickedStep[]) {
  for (const { phaseId, takes, requested, input, plan } of now) {
    const before = was.find((one) => one.phaseId === phaseId);
    if (before?.plan && !before.takes.needsFullName && input.source === before.input.source && same(before.requested, requested)) {
      if (plan && before.takes.accountId && before.takes.accountId !== takes.accountId) return "the proposed account for a step";
      if ((plan || takes.listed) && !same(before.plan.asks, takes.asks)) return "the model for a step";
    }
    const why = takesChanged(before?.takes, takes);
    if (why) return why;
  }
  return undefined;
}

export function usePlans(plans: Plan[]) {
  const rows = plans.map(({ steps, previous, suggestions, usual, draft, set, sameModel, projectId, picked }) => conversations(steps).map((group) => {
    const old = previous?.find((one) => group.ids.includes(one.phaseId));
    const suggested = suggestions?.filter((one) => group.names.includes(one.step));
    const one = suggested?.find((a) => a.accountId !== undefined) ?? suggested?.[0];
    const proposed = draft?.[group.id] === undefined;
    const draftChoice = draft?.[group.id];
    const keep = sameModel && group.ids.includes(sameModel);
    const source = draftChoice ? "owner"
      : proposed && old ? old.same ? "same" : "previous"
      : proposed && one ? one.accountId ? "lead" : "workflow"
      : keep ? "same" : projectId ? "project" : "task";
    const saved = old ? { accountId: old.accountId, ...(old.asks && { asks: old.asks }) }
      : one && { accountId: one.accountId ?? (projectId ? "" : usual?.accountId ?? ""), asks: { model: one.model } };
    const named = picked && old?.same && !old.asks?.model && usual?.asks?.model;
    const raw = (proposed ? named ? usual : saved : draftChoice) ?? usual;
    const pick = (agent: Agent | null) => set({ ...draft, [group.id]: same(agent, usual) ? null : agent });
    return { ...group, raw, source, usual, pick, projectId };
  }));
  const inputs = rows.flat().map(({ ids, label, source, raw, projectId }) => ({
    phaseId: ids[0]!, stepName: label, source, accountId: raw?.accountId ?? "", ...raw?.asks,
    ...(projectId && (source === "workflow" || source === "project") && { projectId }),
  }));
  const answers = useReads(inputs.map(paths.read.stepPlan));
  let index = 0;
  return rows.map((groups) => {
    const all: PickedStep[] = [];
    const shown = groups.map((row) => {
      const { raw, ids, usual, source } = row;
      const i = index++, input = inputs[i]!, plan = answers[i]?.value;
      const agent = plan ? { accountId: plan.accountId, ...(plan.asks && { asks: plan.asks }) } : raw;
      const exception = source !== "task" && source !== "project" && source !== "same" && (source === "workflow" || !same(raw, usual)) && !same(agent, usual);
      const choice = exception ? agent : null;
      if (agent && raw) {
        const pending = !plan || plan.needsFullName;
        const takes = { ...agent, ...(raw.asks?.model && { by: raw.asks.model }), ...(plan?.asks?.model && !plan.blocked && { listed: true as const }), ...(pending && { needsFullName: true as const }) };
        for (const phaseId of ids) {
          all.push({ phaseId, takes, requested: raw, missing: Boolean(plan?.missing), input: { ...input, phaseId }, ...(plan && { plan: { ...plan, phaseId } }), exception });
        }
      }
      return { ...row, choice };
    });
    return { rows: shown, all, agents: all.filter((one) => one.exception) };
  });
}

export function useStepAgents(task: Task, ids: Id[], usual: Agent | undefined, projectId?: Id, sameModel?: Id, picked = false) {
  const [draft, set] = useDraft<Choices>(`steps ${task.id}`);
  const steps = everyStep(task).filter(({ id }) => ids.includes(id));
  const prior = task.startsItself;
  const suggestions = task.suggestedModels?.filter((one) => !steps.some((step) => step.name === one.step && prior?.phaseIds.includes(step.id)));
  return usePlans([{ steps, projectId, sameModel, picked, usual, suggestions, previous: prior?.agents, draft, set }])[0]!;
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
  const inherited = ["task", "project"].map((source) => ({
    source, names: left.filter(({ ids }) => of.all.some((s) => s.plan?.source === source && ids.includes(s.phaseId))).map(({ label }) => label),
  }));
  return <div className={inline ? "contents" : "grid grid-cols-[minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[fit-content(35%)_minmax(0,1fr)]"}>
    {of.agents.length > 0 && inherited.map(({ source, names }) => names.length > 0 && (
      <span key={source} className="col-span-full text-sm text-muted-foreground"><Inert text={names.join(", ")} /> · from the {source}</span>
    ))}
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
        {of.agents.some(({ phaseId, takes }) => takes.needsFullName && ids.includes(phaseId)) && <p className="note col-span-full"><Inert text={of.agents.find(({ phaseId }) => ids.includes(phaseId))?.plan?.blocked ?? WAIT_FOR_NAME} /></p>}
        {account && <div className="col-span-full grid gap-1 empty:hidden"><NotListed account={account} asks={choice?.asks} alone /><BeforeStart account={account} alone short step={label} maySpend={of.all.find((one) => ids.includes(one.phaseId))?.plan?.maySpend} /></div>}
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
