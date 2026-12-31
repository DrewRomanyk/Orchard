import * as paths from "../api/paths.ts";
import type { Account, Agent, Asks, Id } from "../api/types.ts";
import { defaultOf, exactName, isShort, listed, modelName } from "../talk/models.ts";
import { Inert } from "../text/Text.tsx";
import { same } from "../ui/shown.ts";
import { useDraft, useReads } from "../ui/use.ts";
import { hasLimits } from "./whatIsLeft.ts";

/** The agent that is chosen at one place. `null` is another answer there, such as that nobody does it. */
export interface Choosing<T extends Agent | null = Agent> {
  /** Absent if nobody is known. */
  agent: T | undefined;
  /** The owner chose it. */
  picked: boolean;
  pick: (next: T) => void;
  /** The owner leaves without sending it. */
  drop: () => void;
  /** The draft that holds it. Whoever sends the choice names it, so that it goes. */
  draft: string;
}

/** `first` holds until the owner chooses. */
export function useChosen<T extends Agent | null = Agent>(about: string, first: T | undefined): Choosing<T> {
  const draft = `agent ${about}`;
  const [kept, keep] = useDraft<T>(draft);
  return {
    draft, agent: kept === undefined ? first : kept, picked: kept !== undefined,
    // The page loads itself again after an update only once nothing is left that the owner began.
    pick: (next) => keep(first !== undefined && same(next, first) ? undefined : next),
    drop: () => keep(undefined),
  };
}

/** What a tap starts, as exactly as anybody can know it. This is what is sent, and never a name that can stand for another model by then. */
export interface Takes {
  accountId: Id;
  asks?: Asks;
  /** The model as it was chosen. Absent if the tool chooses. */
  by?: string;
  /** Its tool's list says which one that is. */
  listed?: true;
  needsFullName?: true;
}

export function useAllTakes(agents: (Agent | null | undefined)[], accounts: Account[] | undefined): (Takes | undefined)[] {
  const from = agents.map((agent) => {
    const account = accounts?.find(({ id }) => id === agent?.accountId);
    const model = agent?.asks?.model;
    return account && hasLimits(account) && (model === undefined || isShort(model)) ? paths.read.models(account.id) : undefined;
  });
  const all = [...new Set(from.filter((one) => one !== undefined))];
  const lists = useReads(all);
  return agents.map((agent, i) => {
    if (!agent) return undefined;
    const { model: by, effort } = agent.asks ?? {};
    const path = from[i];
    const list = path && lists[all.indexOf(path)]?.value?.models;
    const one = by === undefined ? defaultOf(list) : listed(by, list);
    const model = one?.standsFor ?? (one ? exactName(one, list!) : by);
    const asks = { ...(model !== undefined && { model }), ...(effort !== undefined && { effort }) };
    const needsFullName = Boolean(path && by && !list?.length && accounts?.find((a) => a.id === agent.accountId)?.kind !== "antigravity") || (one?.standsFor !== undefined && one.standsFor !== model);
    return { accountId: agent.accountId, ...(needsFullName && { needsFullName: true as const }), ...(!same(asks, {}) && { asks }), ...(by !== undefined && { by }), ...(one && { listed: true }) };
  });
}

export const WAIT_FOR_NAME = "Wait for the full name of the model or choose another one.";

export const useTakes = (agent: Agent | null | undefined, accounts: Account[] | undefined): Takes | undefined => useAllTakes([agent], accounts)[0];

/** The same choice can mean another model by now. Another choice is the owner's own, and so is no news. */
export function takesChanged(was: Takes | undefined, now: Takes | undefined): string | undefined {
  const before = was?.asks?.model, after = now?.asks?.model;
  if (!was?.listed || before === undefined || before === after || was.accountId !== now?.accountId || was.by !== now.by) return undefined;
  return `the model that it starts with, from ${modelName(before)} to ${after === undefined ? "one that nobody names" : modelName(after)}`;
}

/** What to send of it. */
export const sentAsks = (of: { asks?: Asks | undefined } | undefined): { asks?: Asks } => (of?.asks && !same(of.asks, {}) ? { asks: of.asks } : {});

/** What a run is or was asked for, inside a sentence. `name` is the account's. */
export function InWords({ asks: { model, effort }, name, short = false }: { asks: Asks; name: string; short?: boolean }) {
  if (short && effort === undefined) return model === undefined ? <>Chooses the model</> : <code><Inert text={model} /></code>;
  if (model === undefined) return <><Inert text={name} /> chooses the model{effort === undefined ? " and the effort" : <>, with <Inert text={effort} /> effort</>}</>;
  return <><code><Inert text={model} /></code>{effort === undefined ? <>, and <Inert text={name} /> chooses the effort</> : <> with <Inert text={effort} /> effort</>}</>;
}
