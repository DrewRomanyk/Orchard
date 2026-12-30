import type { ReactNode } from "react";
import type { Account, Agent, Asks, Run } from "../api/types.ts";
import { useAgentSays } from "../talk/Agent.tsx";
import type { Payer } from "../talk/Composer.tsx";
import { nextAs } from "../talk/models.ts";
import { Inert } from "../text/Text.tsx";
import { Facts } from "../ui/parts.tsx";
import { type Choosing, sentAsks, takesChanged, useChosen, useTakes } from "./Asks.tsx";
import { accountsChanged, terms } from "./facts.ts";

/** What the last run was asked for, so that the next one is asked for the same. */
export type Before = Pick<Run, "accountId"> & { asks?: Asks | undefined };

export interface Paying { payer: Payer; choosing: Choosing; /** Who answers next, with what they are asked for. */ agent: Agent | undefined }

/**
 * The account that a tap in a thread starts an agent on. The owner can choose another one each time. `told` is what
 * nobody knows the end of, and `reader` the account of the agent at work, which gets the words whatever is chosen.
 */
export function usePayer({ about, accounts, before, reader, told }: {
  about: string; accounts: Account[] | undefined; before: Before | undefined; reader?: string | undefined; told?: { accountId: string; asks?: Asks } | undefined;
}): Paying {
  const plain = ({ accountId, asks }: Before): Agent => ({ accountId, ...sentAsks({ asks }) });
  const choosing = useChosen(about, before && plain(before));
  const picked = told ? told.accountId : choosing.picked ? choosing.agent?.accountId : undefined;
  const agent = told ? plain(told) : reader === undefined ? choosing.agent : before?.accountId === reader ? plain(before) : { accountId: reader };
  const takes = useTakes(agent, accounts);
  const account = accounts?.find((one) => one.id === agent?.accountId);
  // As the line below the words says it. Two names of a tool can stand for one model, and then a tap sends only the short one.
  const { says } = useAgentSays(account, { of: nextAs(agent?.asks), listed: true, exact: told === undefined && reader === undefined });
  /** Who gets the words. While an agent is at work it is that one, and once it ends it is the one that the owner chose. */
  const gets = (facts: Payer["facts"]) => facts.reader ?? picked ?? facts.last;
  const payer: Payer = {
    account,
    facts: { accounts: accounts?.map(terms) ?? [], ...(before && { last: before.accountId }), ...(reader !== undefined && { reader }), ...(takes && { takes }) },
    changed: (was, now, starts) =>
      (gets(now) !== gets(was) ? starts ? "which account the agent starts on" : "which account the agent at work is on"
        : starts ? takesChanged(was.takes, now.takes) ?? accountsChanged(was.accounts, now.accounts, gets(now) ?? "") : undefined),
    of: (was) => was.accounts.find(({ id }) => id === gets(was)),
    off: account?.budget === "spent" ? "This account’s budget is used up." : undefined,
    says,
    more: (was) => sentAsks(was.takes),
  };
  return { payer, choosing, agent };
}

/** Who pays and what the agent can do as the owner. */
export const Pays = ({ account }: { account: Account }) => (
  <Facts rows={[
    ["Who pays", <Inert text={account.pays} />],
    // One of a plugin says it in full size.
    ...(account.plugin === undefined ? [["Can reach", <Inert text={account.reach} />] as [string, ReactNode]] : []),
  ]} />
);
