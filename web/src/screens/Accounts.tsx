import * as paths from "../api/paths.ts";
import type { Account } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, Title, Wait } from "../ui/parts.tsx";
import { useChange, useRead } from "../ui/use.ts";
import { budgetWord } from "../ui/words.ts";

export function AccountsPage() {
  return (
    <div className="page">
      <Title name="Accounts">Accounts</Title>
      <p className="lede">Agents run with tools you already signed in to. Orchard never reads their passwords or keys.</p>
      <Wait of={useRead(paths.read.accounts)} what="accounts">
        {(accounts) => accounts.length
          ? <ul className="plain rows">{accounts.map((a) => <Row key={a.id} account={a} />)}</ul>
          : <p>No agent tool was found on this computer. Install one, sign in to it, then restart Orchard.</p>}
      </Wait>
    </div>
  );
}

function Row({ account }: { account: Account }) {
  const change = useChange();
  const choose = (budget: "not_set" | "no_limit") =>
    void change.send(paths.account(account.id) + "/budget", { budget }, {
      say: budget === "no_limit" ? "No limit chosen" : "Budget choice removed",
    });
  return (
    <li>
      <h2><Inert text={account.name} /></h2>
      {!account.available && <p className="note">Not available. <Inert text={account.why ?? ""} /></p>}
      <Facts rows={[
        ["Who pays", <Inert text={account.pays} />],
        ["Can reach", <Inert text={account.reach} />],
        ["Starts", account.starts === "ask"
          ? "Only when you tap. Never by itself."
          : "Workers start when you tap. A project’s Lead may start by itself if you allow it there."],
        ["Budget", budgetWord[account.budget]],
      ]} />
      {account.budget === "not_set" && (
        <>
          <p className="quiet">
            You cannot set an amount yet. Until you allow it without a limit, nothing starts by itself on this account. Your own taps still work.
          </p>
          <Act change={change} onAct={() => choose("no_limit")}>Allow without a limit</Act>
        </>
      )}
      {account.budget === "no_limit" && <Act change={change} onAct={() => choose("not_set")}>Remove “no limit”</Act>}
    </li>
  );
}
