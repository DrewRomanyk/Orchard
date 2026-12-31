import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Allowing, SetBudget, SetStarts } from "../api/types.ts";
import { Segmented } from "../components/segmented.tsx";
import { NAMES } from "../talk/Ways.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, More, Wait } from "../ui/parts.tsx";
import { Setting } from "../ui/setting.tsx";
import { choose, useSettings } from "../ui/settings.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useRead } from "../ui/use.ts";
import { budgetWord, count, list } from "../ui/words.ts";
import { AskAgain, Kept, RunsAs } from "./AskAgain.tsx";
import { AtLimit } from "./AtLimit.tsx";
import { terms } from "./facts.ts";
import { Keeps } from "./Keeps.tsx";
import { AllLeft } from "./Left.tsx";
import { LeftRuns } from "./LeftRuns.tsx";
import { Limit, useAccounts } from "./Limit.tsx";
import { ModelsOf } from "./Models.tsx";
import { atOnce, newStarts, ThatStarts } from "./Pause.tsx";
import { hasBill, PaidBy } from "./Paid.tsx";
import { hasLimits } from "./whatIsLeft.ts";

export function AccountsSection() {
  return (
    <div className="page max-w-none p-0">
      <LeftRuns />
      <Wait of={useAccounts()} what="accounts">
        {(accounts) => accounts.length
          ? <ul className="plain rows">{accounts.map((a) => <Row key={a.id} account={a} accounts={accounts} />)}</ul>
          : <p>No agent tool was found on this computer. Install one, sign in to it, then restart Orchard.</p>}
      </Wait>
      <Usual />
      <More title="Details">{() => (
        <>
          <p className="quiet">
            For work paid by use or through a company gateway, add an account in a terminal with <code>target/release/orchard account add</code> in Orchard’s own folder, then restart Orchard.
          </p>
          <p className="quiet">
            When a run ends, Orchard ends what its agent left running. On a Mac, a program can hide from that.
          </p>
        </>
      )}</More>
    </div>
  );
}

/** The other ways stay one tap away at each message. */
function Usual() {
  const { sends = "steer" } = useSettings();
  return (
    <Setting name="While an agent works, Send means">
      {(names) => <Segmented {...names} options={{ steer: NAMES.steer, interrupt: NAMES.interrupt, queue: NAMES.queue }} value={sends} onValueChange={(next) => choose({ sends: next === "steer" ? undefined : next })} />}
    </Setting>
  );
}

/** The tap lets approved work start that only waited for this. So that work stands above it. */
function AllowIt({ account }: { account: Account }) {
  return (
    <Wait of={useRead(paths.read.allowing(account.id))} what="what starts then">
      {(allowing) => (
        <div className="grid gap-2">
          <ThatStarts {...allowing} />
          {allowing.later && <p>From then on, agents on this account that wait for something go on by themselves once it has come.</p>}
          <Budget account={account} budget="no_limit" allowing={allowing}>Allow without a limit{atOnce(allowing) > 0 && ` and start ${count(atOnce(allowing), "agent")}`}</Budget>
        </div>
      )}
    </Wait>
  );
}

const NOTHING: Allowing = { starts: [], goesOn: [], later: false };

function Budget({ account, budget, allowing = NOTHING, children }: { account: Account; budget: SetBudget["budget"]; allowing?: Allowing; children: ReactNode }) {
  const change = useChange();
  // Whether it is ready now says nothing about what it may spend, and the owner may just have asked for that.
  const { ready: _, pays, billed, ...rests } = terms(account);
  const shown = useShown({ ...rests, payer: { pays, billed }, now: allowing.starts, goesOn: allowing.goesOn, later: allowing.later }, {
    now: newStarts.starts, goesOn: newStarts.goesOn,
    id: "the account", name: "the name",
    // The first answer may confirm the same terms while a budget choice is open.
    payer: (was, now) => (was.pays === now.pays && was.billed === "unknown" && now.billed === "plan" ? undefined : "billing"),
    reach: "access", budget: "the budget",
    later: (_, now) => (now ? "what goes on later" : undefined),
    // None of these says anything about what it may spend. Only the owner changes how it starts.
    starts: () => undefined, signedIn: () => undefined, runsAs: () => undefined,
  });
  return (
    <Act change={change} shown={shown} onAct={(was) => void change.send<Account, SetBudget>(paths.account(was.id) + "/budget", {
      budget, was: was.budget, ...(was.now.length > 0 && { starts: was.now.map(({ phaseId, approval }) => ({ phaseId, approval })) }),
      ...(was.goesOn.length > 0 && { goesOn: was.goesOn.map(({ phaseId, generation }) => ({ phaseId, generation })) }),
      ...(was.later && { later: true }),
    }, {
      say: budget === "no_limit" ? "No limit chosen" : "Automatic starts turned off", focus: `account-${was.id}`,
    })}>{children}</Act>
  );
}

/** Whether an account that is paid by use may start by itself. "No limit" is a decision of its own. */
function StartsItself({ account }: { account: Account }) {
  const change = useChange();
  const { id, name, pays, starts, budget, byUse } = account;
  const shown = useShown({ id, name, pays, starts, byUse }, {
    id: "the account", name: "the name", pays: "billing", starts: "how it starts", byUse: "the settings of the account",
  });
  const may = starts === "balanced";
  return (
    <>
      <p className="quiet">
        {may ? "You let this account start by itself." : "This account asks you first."} If you allow it here and in the project,
        worker questions and results you let the Lead accept can start the Lead. <b>Each run costs money, and Orchard does not count it.</b>
      </p>
      {budget === "not_set" && <p className="note">Nothing {may ? "starts" : "would start"} by itself yet, because you did not allow this account without a limit.</p>}
      <Act change={change} shown={shown} onAct={(was) => void change.send<Account, SetStarts>(paths.account(was.id) + "/starts", {
        starts: may ? "ask" : "balanced", byUse: was.byUse!,
      }, { say: may ? "It asks you first again" : "It may start by itself", focus: `account-${was.id}` })}>
        {may ? "Ask me first again" : "Let it start by itself"}
      </Act>
    </>
  );
}

function Row({ account, accounts }: { account: Account; accounts: Account[] }) {
  // Those of the owner's choices that start something here. A backup that waits for a tap starts nothing by itself.
  const backs = accounts.filter(({ atLimit }) => atLimit?.holds && atLimit.step === "backup" && atLimit.accountId === account.id
    && atLimit.backups.some(({ accountId, taps }) => accountId === account.id && !taps));
  // Who gets a bill, and where the account leads, stands in front of the yes to it.
  const access: [string, ReactNode] = ["Access", <Inert text={account.reach} />];
  const shows = hasBill(account) || (account.billed === "unknown" && account.budget === "not_set");
  return (
    <li>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 id={`account-${account.id}`} tabIndex={-1}><Inert text={account.name} /></h2>
        {account.billed !== "plan" && <PaidBy account={account} className="text-muted-foreground" />}
      </div>
      <Limit account={account} work />
      {!account.available && !account.limit && <p className="note">{!account.asking && "Not available. "}<Inert text={account.why ?? ""} /></p>}
      <Kept account={account} />
      <AskAgain account={account} useful={!account.needsRestart && account.plugin === undefined && (account.kept !== undefined || (!account.available && !account.limit))} />
      {/* One that is gone has nothing to say, but earlier work still names it. */}
      {account.pays !== "" && (
        <>
          <RunsAs account={account} />
          <Facts rows={[
            ...(hasBill(account) || account.kind === "antigravity" ? [["Billing", <Inert text={account.pays} />] as [string, ReactNode]] : []),
            ...(shows ? [access] : []),
            ["Budget", budgetWord[account.budget]],
            // A tool that is not ready is not asked.
            ...((account.available || account.limit) && (hasLimits(account) || account.reportsLimits) ? [["What is left", <AllLeft account={account} />]] as [string, ReactNode][] : []),
          ]} />
          {backs.length > 0 && <p>It also goes on by itself with work that reached the limit of <Inert text={list(backs.map(({ name }) => name))} />, as you chose there.</p>}
          <More title={shows ? "Automatic starts" : "Access and automatic starts"}>{() => (
            <Facts rows={[
              ...(shows ? [] : [access]),
              ["Automatic Lead starts", account.starts === "ask" && account.byUse !== undefined
                ? "Off until you allow them below and in the project."
                : account.starts === "ask"
                ? "Never."
                : "Only if the project allows it."],
            ]} />
          )}</More>
        </>
      )}
      {(account.available || account.limit) && account.kind !== "stand_in" && <ModelsOf account={account} />}
      {account.pays !== "" && account.budget === "not_set" && (
        <>
          <p className="quiet">
            You can still start work yourself. Automatic starts need an unlimited budget. Turning them back on does not restore past approvals.
          </p>
          <AllowIt account={account} />
        </>
      )}
      {account.budget === "no_limit" && <Budget account={account} budget="not_set">Turn off automatic starts</Budget>}
      {account.byUse !== undefined && <StartsItself key={account.starts} account={account} />}
      {/* As wide as the row, so that what changes a line stands at its end. */}
      <div className="w-full">
        <AtLimit account={account} accounts={accounts} />
        <Keeps account={account} />
      </div>
    </li>
  );
}
