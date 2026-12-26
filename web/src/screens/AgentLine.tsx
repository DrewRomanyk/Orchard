import { type ReactNode, useId, useState } from "react";
import type { Account, Agent, Asks, Id, Phase, Project } from "../api/types.ts";
import { Choice, Choices, Tick } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { href } from "../ui/route.ts";
import { AskAgain, RunsAs } from "./AskAgain.tsx";
import { type Choosing, PickAsks, useAsks } from "./Asks.tsx";
import { LeftOn } from "./Left.tsx";
import { FullAccess } from "./Plugins.tsx";
import { hasLimits } from "./whatIsLeft.ts";

const PLANS = { codex: "ChatGPT", claude: "Claude", antigravity: "Google" };

/** Who works, how, and who pays, inside a sentence. Whatever is no plan of the owner's comes in the Host's words. */
export function AgentWords({ account, asks: { model, effort } = {} }: { account: Account; asks?: Asks | undefined }) {
  return (
    <>
      <Inert text={account.name} />
      {model && <>, <code><Inert text={model} /></code></>}
      {effort !== undefined && <>, <Inert text={effort} /> effort</>}
      {account.kind === "stand_in" ? ", which costs nothing"
        : account.plugin === undefined && account.byUse === undefined ? `, on your ${PLANS[account.kind]} plan`
        : account.pays && <>. Who pays: <Inert text={account.pays.replace(/\.$/, "")} /></>}
    </>
  );
}

/** Which agent starts: `usual` until the owner takes another one. */
export interface AgentChoice {
  accountId: Id | undefined;
  picked: boolean;
  pick: (id: Id) => void;
  choosing: Choosing;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The project has no agent, and the owner sees that this one becomes it. */
  keeps: boolean;
  /** Absent if the project has one. */
  keep?: { name: string; yes: boolean; set: (yes: boolean) => void };
}

export function useAgent(about: string, usual: Agent | undefined, project: Project | undefined): AgentChoice {
  const [picked, pick] = useState<Id>();
  const [opened, setOpen] = useState<boolean>();
  const [yes, set] = useState(true);
  const choosing = useAsks(about, (id) => (id === usual?.accountId ? usual.asks : undefined));
  // Without a usual one the owner has to choose, so everything is there from the start.
  const open = opened ?? usual === undefined;
  const offers = project !== undefined && !project.agent;
  return {
    accountId: picked ?? usual?.accountId, picked: picked !== undefined, pick, choosing, open, setOpen,
    keeps: offers && open && yes, ...(offers && { keep: { name: project.name, yes, set } }),
  };
}

/** One line that says which agent starts, and behind "Change" everything about it that the owner can choose. */
export function AgentLine({ id, accounts, of, whyNot, phase, alone = false }: {
  /** Different for each place on the page. */
  id: string;
  accounts: Account[] | undefined;
  of: AgentChoice;
  whyNot: (account: Account) => ReactNode;
  /** Where the owner chose before. */
  phase?: Phase | undefined;
  /** See `ChooseAsks`. */
  alone?: boolean;
}) {
  const { accountId, pick, choosing, open, setOpen, keep } = of;
  const choices = useId();
  const account = accounts?.find((a) => a.id === accountId);
  if (!accounts) return <p className="text-muted-foreground">The accounts have not loaded.</p>;
  if (accounts.length === 0) return <p className="text-muted-foreground">No agent tool was found. Look at <a href={href(["accounts"])}>Accounts</a>.</p>;
  return (
    <>
      {account && (
        <p className="text-muted-foreground">
          <AgentWords account={account} asks={choosing.of(account.id).asks} />.{" "}
          <button type="button" className="link touch:min-h-touch" aria-expanded={open} aria-controls={open ? choices : undefined} onClick={() => setOpen(!open)}>Change</button>
        </p>
      )}
      {account && <RunsAs account={account} />}
      {(open || !account) && (
        <div id={choices} className="grid grid-cols-[minmax(0,1fr)] gap-3">
          <fieldset>
            <legend className="font-semibold">Which agent?</legend>
            <Choices>
              {accounts.map((a) => {
                const why = whyNot(a);
                return (
                  <Choice key={a.id} group={`account ${id}`} checked={a.id === accountId} disabled={why !== undefined} onChoose={() => pick(a.id)} title={<Inert text={a.name} />}>
                    {why ?? <>Who pays: <Inert text={a.pays} /></>}
                  </Choice>
                );
              })}
            </Choices>
          </fieldset>
          {accounts.filter((a) => (a.available || a.limit) && hasLimits(a)).map((a) => <LeftOn key={a.id} account={a} />)}
          {/* Nobody knows yet whether these are ready, so asking can help. One that is signed out needs more than that. */}
          {accounts.map((a) => <AskAgain key={a.id} account={a} useful={Boolean(a.asking) && !a.needsRestart} />)}
          {account?.plugin !== undefined && <FullAccess reach={account.reach} />}
          {account && <PickAsks key={account.id} alone={alone} group={id} phase={phase} account={account} asking={choosing.of(account.id)} onAsk={(next) => choosing.ask(account.id, next)} />}
          {keep && <Tick checked={keep.yes} onTick={keep.set}>Take this agent for new work in <Inert text={keep.name} /></Tick>}
        </div>
      )}
    </>
  );
}
