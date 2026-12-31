import { useId, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, AskAtLimit, LimitChoice, LimitStep, Phase, SetAtLimit, Task } from "../api/types.ts";
import { Choice, Choices } from "../components/choice.tsx";
import { Fold, Setting } from "../components/setting.tsx";
import { nextAs } from "../talk/models.ts";
import { Inert } from "../text/Text.tsx";
import { Act, When } from "../ui/parts.tsx";
import { lastOfAgent } from "../ui/phases.ts";
import { same, useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";
import { accountName } from "../ui/words.ts";
import { AgentWords, NextAgent, NotListed } from "./AgentLine.tsx";
import { sentAsks, takesChanged, useChosen, useTakes } from "./Asks.tsx";
import { accountsChanged, notReady, terms } from "./facts.ts";
import { ModelPicker } from "./ModelPicker.tsx";
import { ExtraAccess, Paid } from "./Paid.tsx";

const NAME = "When its limit is reached";
const ASKS = "Waits until the reset, then asks you";

/** What follows once a run on a task ended at the limit of this account. Only the Host decides what can be chosen, and what then starts. */
export function AtLimit({ account, accounts }: { account: Account; accounts: Account[] }) {
  const now = account.atLimit;
  const id = `at-limit-${account.id}`;
  if (!now) return null;
  if (now.locked !== undefined) {
    return <Setting id={id} name={NAME} says={<Inert text={now.locked} />} />;
  }
  return (
    <Fold id={id} name={NAME} called={`what follows when the limit of ${account.name} is reached`} says={<InShort now={now} account={account} accounts={accounts} />}>
      {() => <Choosing key={`${now.number} ${now.holds}`} now={now} account={account} accounts={accounts} />}
    </Fold>
  );
}

const byId = (accounts: Account[], id: string | undefined) => accounts.find((one) => one.id === id);

function InShort({ now, account, accounts }: { now: LimitChoice; account: Account; accounts: Account[] }) {
  if (!now.holds) return <>{ASKS}.{now.ended !== undefined && <> <Inert text={now.ended} /></>}</>;
  if (now.step === "reset") return <>Goes on by itself at the reset, with the same agent if that is possible.</>;
  const next = byId(accounts, now.accountId);
  if (!next) return <>Goes on with <Inert text={now.accountId ?? ""} />.</>;
  const taps = now.backups.some((one) => one.accountId === next.id && one.taps);
  return <>{taps ? "Asks you to go on with " : "Goes on at once with "}<AgentWords account={next === account ? account : next} of={nextAs(now.asks)} />.</>;
}

function Choosing({ now, account, accounts }: { now: LimitChoice; account: Account; accounts: Account[] }) {
  const [group, consent] = [useId(), useId()];
  const change = useChange();
  const [step, setStep] = useState<LimitStep | "ask">(now.holds ? now.step ?? "ask" : "ask");
  const named = now.holds && now.accountId !== undefined ? { accountId: now.accountId, ...(now.asks && { asks: now.asks }) } : undefined;
  const lighter = useChosen(`lighter ${account.id}`, now.step === "lighter" ? named : undefined);
  const backup = useChosen(`backup ${account.id}`, now.step === "backup" ? named : undefined);
  const can = now.backups.filter(({ whyNot }) => whyNot === undefined);
  const cannot = now.backups.flatMap(({ accountId, whyNot }) => (whyNot === undefined ? [] : [{ accountId, whyNot }]));
  const others = accounts.filter(({ id }) => can.some(({ accountId }) => accountId === id));
  const chosen = step === "lighter" ? lighter.agent : step === "backup" ? backup.agent : step === "reset" ? { accountId: account.id } : undefined;
  const next = byId(accounts, chosen?.accountId);
  // At the reset the agent asks for what it asked for before.
  const known = useTakes(step === "reset" ? undefined : chosen, accounts);
  const both = next === undefined || next === account ? [account] : [account, next];
  const taps = can.some(({ accountId, taps }) => accountId === chosen?.accountId && taps);
  const shown = useShown({ now: { number: now.number, holds: now.holds }, accounts: accounts.map(terms), backups: now.backups, takes: known }, {
    now: "what follows at the limit", takes: takesChanged, backups: () => undefined,
    accounts: (was, is) => [account.id, chosen?.accountId ?? account.id].map((id) => accountsChanged(was, is, id)).find((what) => what !== undefined),
  });
  const off = step === "ask" ? !now.holds && "This holds now."
    : step === "lighter" && known?.asks?.model === undefined ? "Choose the model first."
    : !next || (step === "backup" && !others.includes(next)) ? "Choose the backup first."
    : notReady(account) ?? notReady(next) ?? (now.holds && now.step === step && same(chosen, step === "reset" ? { accountId: now.accountId } : named) ? "This is what you chose." : false);
  const picker = (of: typeof lighter, among: Account[], called: string, none: string) => (
    <>
      <ModelPicker alone called={called} none={none} accounts={among} chosen={of.agent} onPick={of.pick} whyNot={notReady} />
      {next && <NotListed alone account={next} asks={of.agent?.asks} />}
    </>
  );
  return (
    <>
      <fieldset>
        <legend className="mb-1.5">When a run on a task ends at the limit of <Inert text={account.name} />, Orchard should</legend>
        <Choices>
          <Choice group={group} checked={step === "ask"} onChoose={() => setStep("ask")} title="Wait until the reset, then ask">
            Nothing starts without you. If Orchard cannot tell when the limit resets, it asks at once.
          </Choice>
          <Choice group={group} checked={step === "reset"} onChoose={() => setStep("reset")} title="Go on by itself at the reset">
            The same agent goes on in its thread if that is possible. Orchard asks you if it cannot tell when the limit resets, or if the agent saves nothing after two resets in a row.
          </Choice>
          <Choice group={group} checked={step === "lighter"} onChoose={() => setStep("lighter")} title="Go on at once with a lighter model" below={picker(lighter, [account], "Lighter model", "Choose a lighter model")}>
            Only the model that you name here, on the same account. It cannot take over the thread. A new agent gets the brief and what was saved. Later steps have their usual model again, after the reset.
          </Choice>
          <Choice group={group} checked={step === "backup"} disabled={can.length === 0} onChoose={() => setStep("backup")} title="Go on with a backup account" below={picker(backup, others, "Backup account", "Choose a backup")}>
            It starts at once. On a Claude plan it waits for your tap. It cannot take over the thread. A new agent gets the brief and what was saved.
            {cannot.map(({ accountId, whyNot }) => (
              <span key={accountId} className="block">Not <Inert text={accountName(accounts, accountId)} />: <Inert text={whyNot} /></span>
            ))}
          </Choice>
        </Choices>
      </fieldset>
      {next && step !== "ask" && (
        <p id={consent} className="note">
          {taps ? <>Orchard starts nothing there by itself. It asks you to go on with <AgentWords account={next} of={nextAs(known?.asks)} />.</>
            : <>With this you let Orchard start the next run without asking you, {step === "reset" ? <>after the reset, with the same model on <Inert text={account.name} /><Paid account={account} /></> : <>at once, with <AgentWords account={next} of={nextAs(known?.asks)} /></>}.</>}
          <ExtraAccess account={next} />
          {" "}It counts for runs on tasks that reach the limit from now on.
          {step !== "reset" && (taps ? " If Orchard cannot tell when the limit resets, or if the next agent reaches a limit too, it asks you without proposing this backup."
            : " Orchard still asks you if it cannot tell when the limit resets, or if the next agent reaches a limit too.")}
          {" "}It ends if you change {next === account ? "the account" : "one of the accounts"} or turn off {taps ? <>the automatic starts of <Inert text={account.name} /></> : <>{next === account ? "its" : "their"} automatic starts</>}
          {step !== "reset" && (both.every(isSilent) ? ", or if the model is not listed any more" : ", if the model is not listed any more")}
          {!both.every(isSilent) && ", or if somebody else signs in"}.
          {both.map((one) => (isSilent(one)
            ? <span key={one.id} className="block"><Inert text={one.name} /> does not say who is signed in, so Orchard cannot notice somebody else there.</span>
            : one.runsAs !== undefined && <span key={one.id} className="block">Orchard asks <Inert text={one.name} /> who is signed in when you tap{taps ? " here" : ", and again right before each start"}.</span>
          ))}
        </p>
      )}
      <Act change={change} shown={shown} off={off} about={next && step !== "ask" ? consent : undefined} look={step === "ask" ? "plain" : "go"} onAct={(was) => {
        const [own, onto] = [account.id, chosen?.accountId].map((id) => was.accounts.find((one) => one.id === id));
        void change.send<Account, SetAtLimit>(paths.account(account.id) + "/at-limit", {
          ...was.now,
          ...(step !== "ask" && own && onto && { then: {
            step, accountId: onto.id, ...sentAsks(was.takes),
            ...(own.signedIn !== undefined && { signedIn: own.signedIn }), ...(onto.signedIn !== undefined && { theirs: onto.signedIn }),
          } }),
        }, {
          say: step === "ask" ? "It asks you first again" : "Saved. Nothing has started.", focus: `at-limit-${account.id}`,
          ...(step === "lighter" && { sent: lighter.draft }), ...(step === "backup" && { sent: backup.draft }),
        });
      }}>{step === "ask" ? "Ask me first" : taps ? "Use this backup" : "Let it go on by itself"}</Act>
    </>
  );
}

/** Every other tool says it when Orchard asks for it, also one that names nobody by itself. */
const isSilent = ({ kind, byUse }: Account) => kind === "antigravity" && byUse === undefined;

/** Who goes on after a limit, as the owner chose it. In short, because it stands in a line of its own. */
export function NextAfterLimit({ phase, task, accounts }: { phase: Phase; task: Task; accounts: Account[] | undefined }) {
  const after = phase.afterLimit!;
  const account = accounts && byId(accounts, after.accountId);
  return account ? <NextAgent account={account} asks={after.asks} goesOn={after.step === "reset" ? lastOfAgent(task, phase) : undefined} /> : <Inert text={after.accountId} />;
}

/** In one line: what happens next with a phase whose run ended at a limit, and when. */
export function GoesOnAfter({ held, ...of }: { phase: Phase; task: Task; accounts: Account[] | undefined; held: boolean }) {
  const after = of.phase.afterLimit!;
  const who = <NextAfterLimit {...of} />;
  const at = after.at !== undefined && <When at={after.at} />;
  if (held) return <>Goes on with {who}, once you resume this task{at && <>, and not before {at}</>}</>;
  if (at && after.guessed) return <>Goes on with {who}, not before {at}</>;
  return <>Goes on {at ? <>at {at}</> : "in a moment"} with {who}</>;
}

/** The owner wants to decide after this run, whatever they chose for the limit of its account. */
export function AskMeInstead({ phase, task }: { phase: Phase; task: Task }) {
  const change = useChange(`phase ${phase.id}`);
  const { generation, accountId, next, stuck } = phase.afterLimit!;
  const shown = useShown({ after: { generation, accountId, next } }, { after: "what follows after the limit" });
  return (
    <Act change={change} shown={shown} onAct={(was) =>
      void change.send<Task, AskAtLimit>(paths.phase(phase.id) + "/ask-at-limit", { generation: was.after.generation }, {
        say: "Orchard asks you instead", shows: paths.read.task(task.id), focus: `begin-${phase.id}`,
      })}>{stuck === undefined ? "Ask me instead" : "Stop trying"}</Act>
  );
}
