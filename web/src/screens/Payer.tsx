import { useState, type ReactNode } from "react";
import type { Account, Asks, Run } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Choice, Choices } from "../components/choice.tsx";
import type { Payer } from "../talk/Composer.tsx";
import { Inert } from "../text/Text.tsx";
import { Facts } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { focusOn } from "../ui/use.ts";
import { AskAgain } from "./AskAgain.tsx";
import { ChooseAsks, notNamed, sentAsks, useAsks } from "./Asks.tsx";
import { accountsChanged, notReady, terms } from "./facts.ts";

/** What the last run was asked for, so that the next one is asked for the same. */
export type Before = Pick<Run, "accountId"> & { asks?: Asks | undefined };

/**
 * The account that a tap in a thread starts an agent on. The owner can choose another one each time. `picked` is what they
 * chose, and `reader` the account of the agent at work, which gets the words whatever is chosen.
 */
export function usePayer({ about, accounts, picked, before, reader }: {
  about: string; accounts: Account[] | undefined; picked: string | undefined; before: Before | undefined; reader?: string | undefined;
}) {
  const choosing = useAsks(about, (id) => (before?.accountId === id ? before.asks : undefined));
  const chosen = picked ?? before?.accountId;
  const account = accounts?.find((one) => one.id === (reader ?? chosen));
  const asking = choosing.of(account?.id);
  /** Who gets the words, by what the owner read. */
  const read = (was: Payer["facts"]) => was.reader ?? picked ?? was.last;
  const payer: Payer = {
    account,
    facts: { accounts: accounts?.map(terms) ?? [], ...(before && { last: before.accountId }), ...(reader !== undefined && { reader }) },
    changed: (was, now, starts) =>
      (now.reader !== undefined && now.reader !== read(was) ? "which account the agent at work is on"
        : !starts ? undefined
        // Without a choice of the owner the next run goes on with the account of the last one, and that can become another.
        : picked === undefined && now.last !== was.last ? "which account the agent starts on"
        : accountsChanged(was.accounts, now.accounts, chosen ?? "")),
    of: (was) => was.accounts.find(({ id }) => id === read(was)),
    off: account?.budget === "spent" ? "This account’s budget is used up." : notNamed(asking),
    more: sentAsks(asking),
  };
  return { payer, chosen, choosing, asking };
}

/** Who pays, what the agent can do as the owner, and the way to choose another account, model or effort. */
export function Pays({ group, accounts, payer: { payer, chosen, choosing, asking }, pick }: {
  group: string; accounts: Account[] | undefined; payer: ReturnType<typeof usePayer>; pick: (account: string) => void;
}) {
  const { account } = payer;
  const [open, setOpen] = useState(false);
  const list = `accounts ${group}`;
  if (!accounts) return <p className="text-muted-foreground">The accounts have not loaded.</p>;
  if (!accounts.length) return <p>No agent tool was found. Look at <a className="text-primary" href={href(["accounts"])}>Accounts</a>.</p>;
  return (
    <>
      {account && <Facts rows={[
        ["Starts", <>An agent on <Inert text={account.name} /></>],
        ["Who pays", <Inert text={account.pays} />],
        // One of a plugin says it in full size.
        ...(account.plugin === undefined ? [["Can reach", <Inert text={account.reach} />] as [string, ReactNode]] : []),
      ]} />}
      {open || !account ? (
        <fieldset>
          <legend id={list} tabIndex={-1} className="font-semibold">Which account?</legend>
          <Choices>
            {accounts.map((one) => (
              <Choice key={one.id} group={`account ${group}`} checked={one.id === chosen} disabled={notReady(one) !== undefined} onChoose={() => { setOpen(true); pick(one.id); }} title={<Inert text={one.name} />}>
                {one.available && "Who pays: "}<Inert text={one.available ? one.pays : one.why ?? "Not available"} />
              </Choice>
            ))}
          </Choices>
          {accounts.filter((one) => one.id !== account?.id).map((one) => <AskAgain key={one.id} account={one} useful={Boolean(one.asking) && !one.needsRestart} />)}
        </fieldset>
      ) : accounts.length > 1 && (
        <Button variant="outline" size="sm" onClick={() => { setOpen(true); focusOn(list); }}>Choose another account</Button>
      )}
      {account && <ChooseAsks group={group} account={account} asking={asking} onAsk={(next) => choosing.ask(account.id, next)} />}
    </>
  );
}
