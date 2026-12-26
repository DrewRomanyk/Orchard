import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Account, SetBudget, SetStarts } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, Title, Wait } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";
import { budgetWord } from "../ui/words.ts";
import { AskAgain, Kept } from "./AskAgain.tsx";
import { terms } from "./facts.ts";
import { AllLeft } from "./Left.tsx";
import { Limit, useAccounts } from "./Limit.tsx";
import { ModelsOf } from "./Models.tsx";
import { FullAccess, Plugins, RiskOf } from "./Plugins.tsx";
import { TakeBack } from "./TakeBack.tsx";
import { hasLimits } from "./whatIsLeft.ts";

export function AccountsPage() {
  return (
    <div className="page">
      <Title name="Accounts">Accounts</Title>
      <p className="lede">Agents run with tools you already signed in to. Orchard never reads their passwords or keys.</p>
      <p className="quiet">
        Is your work paid by use, or does it go through a company gateway? Add an account for that in a terminal, with <code>target/release/orchard account add</code> in Orchard’s own folder, then restart Orchard. The page cannot do it, because such an account has a command that Orchard runs as you.
      </p>
      <p className="quiet">
        When a run ends, Orchard ends what its agent left running. If Orchard runs on a Mac, a program can hide from that. The end of a run then only means that Orchard found nothing more of it.
      </p>
      <Wait of={useAccounts()} what="accounts">
        {(accounts) => accounts.length
          ? <ul className="plain rows">{accounts.map((a) => <Row key={a.id} account={a} />)}</ul>
          : <p>No agent tool was found on this computer. Install one, sign in to it, then restart Orchard.</p>}
      </Wait>
      <Plugins />
    </div>
  );
}

function Budget({ account, budget, children }: { account: Account; budget: SetBudget["budget"]; children: string }) {
  const change = useChange();
  // Whether it is ready now says nothing about what it may spend, and the owner may just have asked for that.
  const { ready: _, ...rests } = terms(account);
  const shown = useShown(rests, {
    id: "the account", name: "the name", pays: "who pays",
    reach: "what it can reach", budget: "the budget",
    // None of these says anything about what it may spend. Only the owner changes how it starts.
    starts: () => undefined, risk: () => undefined, signedIn: () => undefined, runsAs: () => undefined, plugin: () => undefined,
  });
  return (
    <Act change={change} shown={shown} onAct={(was) => void change.send<Account, SetBudget>(paths.account(was.id) + "/budget", { budget, was: was.budget }, {
      say: budget === "no_limit" ? "No limit chosen" : "Budget choice removed", focus: `account-${was.id}`,
    })}>{children}</Act>
  );
}

/** Whether an account that is paid by use may start by itself. "No limit" is a decision of its own. */
function StartsItself({ account }: { account: Account }) {
  const change = useChange();
  const { id, name, pays, starts, budget, byUse } = account;
  const shown = useShown({ id, name, pays, starts, byUse }, {
    id: "the account", name: "the name", pays: "who pays", starts: "how it starts", byUse: "the settings of the account",
  });
  const may = starts === "balanced";
  return (
    <>
      <p className="quiet">
        {may ? "You let this account start by itself. A worker’s question, or a result that you let the Lead accept, may start the Lead of a project on it"
          : "This account asks you first. If you let it start by itself, a worker’s question, or a result that you let the Lead accept, may start the Lead of a project on it"}, but
        only where you also allow that in the project. <b>Each run costs money, and Orchard does not count it.</b>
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

function Row({ account }: { account: Account }) {
  // Only another yes of the owner helps then, further down.
  const takenBack = account.plugin !== undefined && account.confirmedAt === undefined;
  return (
    <li>
      <h2 id={`account-${account.id}`} tabIndex={-1}><Inert text={account.name} /></h2>
      <Limit account={account} />
      {!account.available && !account.limit && <p className="note">{!account.asking && "Not available. "}<Inert text={account.why ?? ""} /></p>}
      <Kept account={account} />
      <AskAgain account={account} useful={!account.needsRestart && !takenBack && (account.kept !== undefined || (!account.available && !account.limit))} />
      {/* One that is gone has nothing to say, but earlier work still names it. */}
      {account.pays !== "" && <Facts rows={[
        ["Who pays", <Inert text={account.pays} />],
        ...(account.runsAs === undefined ? [] : [["Runs as", <Inert text={account.runsAs} />]] as [string, ReactNode][]),
        ...(account.plugin === undefined ? [["Can reach", <Inert text={account.reach} />]] as [string, ReactNode][] : []),
        ["Starts", account.starts === "ask" && account.byUse !== undefined
          ? "When you tap, or where you approved it beforehand. A project’s Lead does not start by itself on it, unless you allow that below."
          : account.starts === "ask"
          ? "When you tap, or where you approved it beforehand. A project’s Lead never starts by itself on it."
          : "When you tap, or where you approved it beforehand. A project’s Lead may start by itself if you allow it there."],
        ["Budget", budgetWord[account.budget]],
        // A tool that is not ready is not asked.
        ...((account.available || account.limit) && hasLimits(account) ? [["What is left", <AllLeft account={account} />]] as [string, ReactNode][] : []),
      ]} />}
      {account.plugin !== undefined && <FullAccess reach={account.reach} />}
      <RiskOf account={account} />
      {(account.available || account.limit) && account.kind !== "stand_in" && <ModelsOf account={account} />}
      {account.pays !== "" && account.budget === "not_set" && (
        <>
          <p className="quiet">
            You cannot set an amount yet. Until you allow it without a limit, nothing starts by itself on this account. Your own taps still work. What you approved before you removed “no limit” does not come back.
          </p>
          <Budget account={account} budget="no_limit">Allow without a limit</Budget>
        </>
      )}
      {account.budget === "no_limit" && <Budget account={account} budget="not_set">Remove “no limit”</Budget>}
      {account.byUse !== undefined && <StartsItself key={account.starts} account={account} />}
      {account.confirmedAt !== undefined && <TakeBack yes={{ of: "account", id: account.id, name: account.name, at: account.confirmedAt }} />}
    </li>
  );
}
