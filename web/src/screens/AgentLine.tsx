import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Agent, Asks, Id, Phase, Project } from "../api/types.ts";
import { Tick } from "../components/choice.tsx";
import { Agent as Is } from "../talk/Agent.tsx";
import { isGone, modelName, type Knows } from "../talk/models.ts";
import { Inert } from "../text/Text.tsx";
import { href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { AskAgain, Kept, RunsAs } from "./AskAgain.tsx";
import { type Choosing, type Takes, useChosen, useTakes } from "./Asks.tsx";
import { LeftOn } from "./Left.tsx";
import { Limit, Unspent } from "./Limit.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { type StartsWho, Through } from "./Plugins.tsx";
import { hasLimits } from "./whatIsLeft.ts";

const PLANS = { codex: "ChatGPT", claude: "Claude", antigravity: "Google" };

/** In short, beside its name. */
export const PaidBy = ({ account }: { account: Account }) => (
  account.kind === "stand_in" ? "Costs nothing"
    : account.plugin === undefined && account.byUse === undefined ? `On your ${PLANS[account.kind]} plan`
    : account.pays && <>Who pays: <Inert text={account.pays} /></>
);

/** Who works, how, and who pays, inside a sentence. `of` is its last run, or what it is asked for. Whatever is no plan of the owner's comes in the Host's words. */
export function AgentWords({ account, of = { next: true }, ...rest }: { account: Account; of?: Knows | undefined; unasked?: boolean; exact?: boolean }) {
  return (
    <>
      <Is account={account} of={of} {...rest} inSentence />
      {account.kind === "stand_in" ? ", which costs nothing"
        : account.plugin === undefined && account.byUse === undefined ? `, on your ${PLANS[account.kind]} plan`
        : account.pays && <>. Who pays: <Inert text={account.pays.replace(/\.$/, "")} /></>}
    </>
  );
}

/** What the owner has to know about an agent before their tap starts it. Nothing of it is folded. */
export function BeforeStart({ account, who, alone = false }: {
  account: Account;
  who: StartsWho;
  /** It starts while nobody looks on, so it needs a budget. */
  alone?: boolean;
}) {
  return (
    <>
      <RunsAs account={account} />
      <Through account={account} who={who} />
      <Limit account={account} />
      <Kept account={account} />
      {alone && <Unspent account={account} />}
      {hasLimits(account) && <LeftOn key={account.id} account={account} />}
    </>
  );
}

/** Which agent starts: `usual` until the owner takes another one. */
export interface AgentChoice extends Choosing {
  /** Whether it is known who that is, or that nobody is. */
  sure: boolean;
  accountId: Id | undefined;
  /** What a tap starts and sends. */
  takes: Takes | undefined;
  /** The project has no agent, and the owner sees that the one they took becomes it. */
  keeps: boolean;
  /** Absent if the project has one, and until the owner took another agent. */
  keep?: { yes: boolean; set: (yes: boolean) => void };
  /** What to say after the tap about that, or nothing. */
  receipt: (account: string) => string;
}

export function useAgent(about: string, { usual, sure }: { usual: Agent | undefined; sure: boolean }, project: Project | undefined, accounts: Account[] | undefined): AgentChoice {
  const choosing = useChosen(about, usual);
  // Who was offered an agent takes another one for this task only, unless they say more.
  const [yes = usual === undefined, set] = useState<boolean>();
  const { agent, picked } = choosing;
  const offers = project !== undefined && !project.agent && picked && agent?.accountId !== usual?.accountId;
  const keeps = offers && yes;
  return {
    ...choosing, sure, accountId: agent?.accountId, takes: useTakes(agent, accounts),
    keeps, receipt: (account) => (keeps ? ` New tasks in ${project.name} use ${account} from now on.` : ""), ...(offers && { keep: { yes, set } }),
  };
}

/** Orchard puts no other model in its place, so whoever goes on has to know. */
export function NotListed({ account, asks, alone = false, brief = false }: { account: Account; asks: Asks | undefined; /** Nobody taps for it, and then nothing starts. */ alone?: boolean; brief?: boolean }) {
  const model = asks?.model;
  const offered = useRead(model !== undefined && hasLimits(account) && (account.available || account.limit !== undefined) ? paths.read.models(account.id) : undefined).value;
  if (!isGone(model, offered)) return null;
  const says = <><Inert text={account.name} /> does not list <Inert text={modelName(model!)} /> now.</>;
  return brief ? <span>{says}</span> : <p className="note">{says} {alone ? "So nothing starts by itself with it." : "It is asked for it all the same, and can refuse it."}</p>;
}

/** What a start that nobody looks at does without its model. */
export const MayGo = ({ name }: { name: string }) =>
  <p className="text-sm text-muted-foreground">If <Inert text={name} /> does not list this model any more by then, nothing starts and you read why.</p>;

/** Which agent starts, the way to choose another one, and what the owner has to know before the tap. */
export function AgentLine({ accounts, of, whyNot, phase, alone = false }: {
  accounts: Account[] | undefined;
  of: AgentChoice;
  whyNot: (account: Account) => string | undefined;
  /** Where the owner chose before. */
  phase?: Phase | undefined;
  /** See `ModelPicker` and `BeforeStart`. */
  alone?: boolean;
}) {
  const { agent, accountId, pick, keep, takes } = of;
  const account = accounts?.find((a) => a.id === accountId);
  if (!accounts) return <p className="text-muted-foreground">The accounts have not loaded.</p>;
  if (accounts.length === 0) return <p className="text-muted-foreground">No agent tool was found. Look at <a href={href(["accounts"])}>Accounts</a>.</p>;
  if (!account && !of.sure) return <p className="text-muted-foreground">The agent has not loaded.</p>;
  const before = phase?.chosenBefore ?? [];
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <ModelPicker accounts={accounts} chosen={agent} onPick={pick} whyNot={whyNot} alone={alone} {...(before.length > 0 && { before: { title: "Chosen before", agents: before } })} />
        {account && <span className="text-sm text-muted-foreground"><PaidBy account={account} /></span>}
      </div>
      {account && <NotListed account={account} asks={agent?.asks} alone={alone} />}
      {keep && <Tick checked={keep.yes} onTick={keep.set}><span className="text-sm text-muted-foreground">Use for all new tasks in this project</span></Tick>}
      {account && alone && takes?.asks?.model !== undefined && <MayGo name={account.name} />}
      {account && <BeforeStart account={account} who="worker" alone={alone} />}
      {/* Nobody knows yet whether it is ready, so asking can help. One that is signed out needs more than that. */}
      {account && <AskAgain key={account.id} account={account} useful={Boolean(account.asking) && !account.needsRestart} />}
    </>
  );
}
