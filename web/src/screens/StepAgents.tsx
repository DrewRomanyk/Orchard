import { useRef, useState } from "react";
import type { Account, Agent, Id, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { SearchMenu, SearchRows } from "../components/command.tsx";
import { Inert } from "../text/Text.tsx";
import { everyStep } from "../ui/optional.ts";
import { same } from "../ui/shown.ts";
import { useDraft } from "../ui/use.ts";
import { BeforeStart, NotListed } from "./AgentLine.tsx";
import { useAllTakes, type Takes } from "./Asks.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { PaidBy } from "./Paid.tsx";

interface Group { id: string; ids: Id[]; label: string }
export interface PickedStep { phaseId: Id; takes: Takes }

function conversations(task: Task, ids: Id[]) {
  const groups = new Map<string, Group>();
  for (const step of everyStep(task)) {
    if (!ids.includes(step.id)) continue;
    const id = step.sharesAgent ? `phase ${step.partOf}` : `step ${step.id}`;
    const group = groups.get(id) ?? { id, ids: [], label: step.name };
    group.ids.push(step.id);
    if (group.ids.length > 1) group.label = step.partOf!;
    groups.set(id, group);
  }
  return [...groups.values()];
}

export function useStepAgents(task: Task, ids: Id[], usual: Agent | undefined, accounts: Account[] | undefined) {
  const groups = conversations(task, ids);
  const [draft, set] = useDraft<Record<string, Agent | null>>(`steps ${task.id}`);
  const [editing, edit] = useState<string>();
  const rows = groups.map((group) => {
    const previous = task.startsItself?.agents?.find((one) => group.ids.includes(one.phaseId));
    const saved = previous && { accountId: previous.accountId, ...(previous.asks && { asks: previous.asks }) };
    const choice = draft?.[group.id] === undefined ? saved : draft[group.id];
    const pick = (agent: Agent | null) => {
      set({ ...draft, [group.id]: same(agent, usual) ? null : agent });
      edit(undefined);
    };
    return { ...group, choice, pick };
  });
  const all = useAllTakes(rows.map((row) => row.choice), accounts);
  const agents = rows.flatMap(({ ids }, i) => all[i] ? ids.map((phaseId) => ({ phaseId, takes: all[i]! })) : []);
  return { rows, agents, editing, edit, drop: () => set(undefined) };
}

export function StepAgents({ of, accounts, usual, whyNot }: {
  of: ReturnType<typeof useStepAgents>; accounts: Account[] | undefined; usual: Agent | undefined;
  whyNot: (account: Account) => string | undefined;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, show] = useState(false);
  const { rows, editing, edit } = of;
  const left = rows.filter((row) => !row.choice && row.id !== editing);
  if (!accounts || (rows.length < 2 && !rows.some((row) => row.choice))) return null;
  return <>
    {rows.map(({ id, choice, label, pick }) => {
      if (!choice && id !== editing) return null;
      const account = accounts.find((one) => one.id === choice?.accountId);
      return <div key={id} className="grid min-w-0 gap-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <b><Inert text={label} /></b>
          <ModelPicker called={`Agent for ${label}`} accounts={accounts} chosen={choice ?? usual} onPick={pick} whyNot={whyNot} alone />
          {account && <PaidBy account={account} short className="text-sm text-muted-foreground" />}
          <Button variant="ghost" size="sm" onClick={() => pick(null)}>{choice ? "Use task agent" : "Cancel"}</Button>
        </div>
        {choice && !account && <p className="note"><Inert text={choice.asks?.model ?? choice.accountId} /> is unavailable.</p>}
        {account && <><NotListed account={account} asks={choice?.asks} alone /><BeforeStart account={account} alone short /></>}
      </div>;
    })}
    {left.length > 0 && <>
      <Button ref={button} variant="ghost" size="sm" className="justify-self-start" onClick={() => show(true)}>Change agent by step</Button>
      <SearchMenu open={open} onOpenChange={show} title="Choose a step" button={button}>
        {() => <SearchRows title="Choose a step" placeholder="Search steps" empty="No matching step" groups={(query) => [{ items: left.filter(({ label }) => label.toLowerCase().includes(query.toLowerCase())) }]} onPick={({ id }) => { edit(id); show(false); }} />}
      </SearchMenu>
    </>}
  </>;
}
