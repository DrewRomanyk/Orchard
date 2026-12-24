import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Account, SetBudget } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, Title, Wait } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";
import { budgetWord } from "../ui/words.ts";
import { AskAgain, Kept } from "./AskAgain.tsx";
import { terms } from "./facts.ts";
import { Limit, useAccounts } from "./Limit.tsx";
import { ModelsOf } from "./Models.tsx";
import { FullAccess, Plugins, RiskOf } from "./Plugins.tsx";

export function AccountsPage() {
  return (
    <div className="page">
      <Title name="Accounts">Accounts</Title>
      <p className="lede">Agents run with tools you already signed in to. Orchard never reads their passwords or keys.</p>
      <p className="quiet">
        Is your work paid by use, or does it go through a company gateway? Add an account for that in a terminal, with <code>orchard account add</code>, then restart Orchard. The page cannot do it, because such an account has a command that Orchard runs as you.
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
    reach: "what it can reach", budget: "the budget", starts: "how it starts",
    // None of these says anything about what it may spend.
    risk: () => undefined, signedIn: () => undefined, runsAs: () => undefined,
  });
  return (
    <Act change={change} shown={shown} onAct={(was) => void change.send<Account, SetBudget>(paths.account(was.id) + "/budget", { budget, was: was.budget }, {
      say: budget === "no_limit" ? "No limit chosen" : "Budget choice removed", focus: `account-${was.id}`,
    })}>{children}</Act>
  );
}

function Row({ account }: { account: Account }) {
  return (
    <li>
      <h2 id={`account-${account.id}`} tabIndex={-1}><Inert text={account.name} /></h2>
      <Limit account={account} />
      {!account.available && !account.limit && <p className="note">{!account.asking && "Not available. "}<Inert text={account.why ?? ""} /></p>}
      <Kept account={account} />
      <AskAgain account={account} useful={!account.needsRestart && (account.kept !== undefined || (!account.available && !account.limit))} />
      {/* One that is gone has nothing to say, but earlier work still names it. */}
      {account.pays !== "" && <Facts rows={[
        ["Who pays", <Inert text={account.pays} />],
        ...(account.plugin === undefined ? [["Can reach", <Inert text={account.reach} />]] as [string, ReactNode][] : []),
        ["Starts", account.plugin !== undefined ? "Only when you tap, each time. Nothing starts by itself on it."
          : account.starts === "ask"
          ? "When you tap, or where you approved it beforehand. A project’s Lead never starts by itself on it."
          : "When you tap, or where you approved it beforehand. A project’s Lead may start by itself if you allow it there."],
        ["Budget", budgetWord[account.budget]],
      ]} />}
      {account.plugin !== undefined && <FullAccess reach={account.reach} />}
      <RiskOf account={account} />
      {(account.available || account.limit) && account.kind !== "stand_in" && account.plugin === undefined && <ModelsOf account={account} />}
      {account.pays !== "" && account.budget === "not_set" && account.plugin === undefined && (
        <>
          <p className="quiet">
            You cannot set an amount yet. Until you allow it without a limit, nothing starts by itself on this account. Your own taps still work.
          </p>
          <Budget account={account} budget="no_limit">Allow without a limit</Budget>
        </>
      )}
      {account.budget === "no_limit" && <Budget account={account} budget="not_set">Remove “no limit”</Budget>}
    </li>
  );
}
