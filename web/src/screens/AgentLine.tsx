import { type ReactNode, useId, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Agent, Asks, Id, Phase, Project, Run } from "../api/types.ts";
import { Choice, Choices, Tick } from "../components/choice.tsx";
import { Agent as Is } from "../talk/Agent.tsx";
import { defaultOf, goesOnAs, inFull, isSameAgent, modelOf, nextAs, type Knows, type LastRun } from "../talk/models.ts";
import { Inert } from "../text/Text.tsx";
import { href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { AskAgain, Kept, RunsAs } from "./AskAgain.tsx";
import { type Choosing, ChooseAsks, useAsks } from "./Asks.tsx";
import { LeftOn } from "./Left.tsx";
import { Limit, Unspent } from "./Limit.tsx";
import { type StartsWho, Through } from "./Plugins.tsx";
import { hasLimits } from "./whatIsLeft.ts";

const PLANS = { codex: "ChatGPT", claude: "Claude", antigravity: "Google" };

/** Who works, how, and who pays, inside a sentence. `of` is what it is asked for. Whatever is no plan of the owner's comes in the Host's words. */
export function AgentWords({ account, of = {} }: { account: Account; of?: Knows | undefined }) {
  return (
    <>
      <Is account={account} of={{ ...of, next: true }} />
      {account.kind === "stand_in" ? ", which costs nothing"
        : account.plugin === undefined && account.byUse === undefined ? `, on your ${PLANS[account.kind]} plan`
        : account.pays && <>. Who pays: <Inert text={account.pays.replace(/\.$/, "")} /></>}
    </>
  );
}

/**
 * Who does the next run, in the same words as `AgentWords`. `goesOn` is the last run of the agent that would go on, see
 * `lastOfAgent`, and without one `last` is what this account did before.
 */
export function NextAgent({ account, asks, goesOn, last }: { account: Account; asks: Asks | undefined; goesOn: LastRun | undefined; last?: Run | undefined }) {
  const same = goesOn && isSameAgent(goesOn, account.id, asks) ? goesOn : undefined;
  return <AgentWords account={account} of={same ? goesOnAs(asks, same) : nextAs(asks, last?.accountId === account.id ? last : undefined)} />;
}

/** Its tool can still refuse to go on. Then a new agent begins in the same run, and that can have another model if nobody chose one. */
export function IfNew({ account, asks, goesOn }: { account: Account; asks: Asks | undefined; goesOn: LastRun | undefined }) {
  const same = goesOn && asks?.model === undefined && isSameAgent(goesOn, account.id, asks) ? goesOnAs(asks, goesOn) : undefined;
  const list = useRead(same && account.kind !== "stand_in" && account.plugin === undefined ? paths.read.models(account.id) : undefined).value?.models;
  const usual = defaultOf(list);
  const had = same && modelOf(same);
  if (usual === undefined || (had !== undefined && inFull(had, list) === usual)) return null;
  return <p className="text-muted-foreground">If it cannot go on, a new agent takes over with <Inert text={usual} />.</p>;
}

/**
 * One line that says who works, and behind "Change" what the owner can take instead. It is the same at each start, at an
 * answer and in the Lead's list of new tasks. Without `children` there is nobody yet, and the choices stand open. They keep
 * their place once there is somebody, so a choice made with a key keeps the focus.
 */
export function Changeable({ children, changes, open, setOpen, choices }: {
  children?: ReactNode;
  /** What "Change" changes, where the page has several of them. */
  changes?: string;
  open: boolean; setOpen: (open: boolean) => void; choices: () => ReactNode;
}) {
  const id = useId();
  return (
    <>
      {children !== undefined && <p className="text-muted-foreground">
        {children} · <button type="button" aria-label={changes && `Change ${changes}`} className="link touch:min-h-touch" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>Change</button>
      </p>}
      {(open || children === undefined) && <div id={id} className="grid grid-cols-[minmax(0,1fr)] gap-3">{choices()}</div>}
    </>
  );
}

/** Every agent with who pays for it, or why it cannot start now. `children` are other answers. */
export function Agents({ group, accounts, chosen, whyNot, pick, disabled = false, mark, children }: {
  /** Different for each place on the page. */
  group: string;
  accounts: Account[];
  chosen: Id | undefined;
  whyNot: (account: Account) => ReactNode;
  pick: (id: Id) => void;
  disabled?: boolean;
  mark?: { id: Id; says: string };
  children?: ReactNode;
}) {
  return (
    <fieldset>
      <legend className="font-semibold">Which agent?</legend>
      <Choices>
        {accounts.map((a) => {
          const why = whyNot(a);
          return (
            <Choice key={a.id} group={group} checked={a.id === chosen} disabled={disabled || why !== undefined} onChoose={() => pick(a.id)}
              title={<><Inert text={a.name} />{a.id === mark?.id && <span className="font-normal text-muted-foreground"> · {mark.says}</span>}</>}>
              {why ?? <>Who pays: <Inert text={a.pays} /></>}
            </Choice>
          );
        })}
        {children}
      </Choices>
    </fieldset>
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
export interface AgentChoice {
  /** Whether it is known who that is, or that nobody is. */
  sure: boolean;
  accountId: Id | undefined;
  picked: boolean;
  pick: (id: Id) => void;
  choosing: Choosing;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The project has no agent, and the owner sees that the one they took becomes it. */
  keeps: boolean;
  /** Absent if the project has one, and until the owner took another agent. */
  keep?: { yes: boolean; set: (yes: boolean) => void };
  /** What to say after the tap about that, or nothing. */
  receipt: (account: string) => string;
}

export function useAgent(about: string, { usual, sure }: { usual: Agent | undefined; sure: boolean }, project: Project | undefined): AgentChoice {
  const [picked, pick] = useState<Id>();
  const [opened, setOpen] = useState<boolean>();
  // Who was offered an agent takes another one for this task only, unless they say more.
  const [yes = usual === undefined, set] = useState<boolean>();
  const choosing = useAsks(about, (id) => (id === usual?.accountId ? usual.asks : undefined));
  // Without a usual one the owner has to choose, so everything is there from the start.
  const open = opened ?? (sure && usual === undefined);
  const offers = project !== undefined && !project.agent && picked !== undefined && picked !== usual?.accountId;
  const keeps = offers && open && yes;
  return {
    sure, accountId: picked ?? usual?.accountId, picked: picked !== undefined, pick, choosing, open, setOpen,
    keeps, receipt: (account) => (keeps ? ` New tasks in ${project.name} use ${account} from now on.` : ""), ...(offers && { keep: { yes, set } }),
  };
}

/** Which agent starts, everything about it that the owner can choose, and what they have to know before the tap. */
export function AgentLine({ id, accounts, of, whyNot, phase, goesOn, alone = false }: {
  /** Different for each place on the page. */
  id: string;
  accounts: Account[] | undefined;
  of: AgentChoice;
  whyNot: (account: Account) => ReactNode;
  /** Where the owner chose before. */
  phase?: Phase | undefined;
  /** The last run of the agent that would go on here, see `lastOfAgent`. */
  goesOn?: LastRun | undefined;
  /** See `ChooseAsks` and `BeforeStart`. */
  alone?: boolean;
}) {
  const { accountId, pick, choosing, open, setOpen, keep } = of;
  const account = accounts?.find((a) => a.id === accountId);
  if (!accounts) return <p className="text-muted-foreground">The accounts have not loaded.</p>;
  if (accounts.length === 0) return <p className="text-muted-foreground">No agent tool was found. Look at <a href={href(["accounts"])}>Agents and plans</a>.</p>;
  const choices = () => (
    <>
      <Agents group={`account ${id}`} accounts={accounts} chosen={accountId} whyNot={whyNot} pick={pick} />
      {keep && <Tick checked={keep.yes} onTick={keep.set}><span className="text-sm text-muted-foreground">Use for all new tasks in this project</span></Tick>}
      {/* Nobody knows yet whether these are ready, so asking can help. One that is signed out needs more than that. */}
      {accounts.map((a) => <AskAgain key={a.id} account={a} useful={Boolean(a.asking) && !a.needsRestart} />)}
      {account && <ChooseAsks key={account.id} alone={alone} group={id} phase={phase} account={account} keeps={goesOn?.accountId === account.id && goesOn.asks?.model === undefined} asking={choosing.of(account.id)} onAsk={(next) => choosing.ask(account.id, next)} />}
    </>
  );
  if (!account && !of.sure) return <p className="text-muted-foreground">The agent has not loaded.</p>;
  return (
    <>
      <Changeable open={open} setOpen={setOpen} choices={choices}>{account && <NextAgent account={account} asks={choosing.of(account.id).asks} goesOn={goesOn} last={phase?.run} />}</Changeable>
      {account && !open && <IfNew account={account} asks={choosing.of(account.id).asks} goesOn={goesOn} />}
      {account && goesOn && !isSameAgent(goesOn, account.id, choosing.of(account.id).asks) && <p className="note">With this choice a new agent takes over from the saved work.</p>}
      {account && <BeforeStart account={account} who="worker" alone={alone} />}
    </>
  );
}
