import * as paths from "../api/paths.ts";
import type { Account, Lead, LeadMessage, Paused, Project } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import type { Change } from "../ui/use.ts";
import { accountsChanged, terms } from "./facts.ts";
import { useAccounts } from "./Limit.tsx";
import { CLEANS_UP, Send, type HandedOver, type Partner, type Written } from "./Talk.tsx";

// The Lead of a project, as whom the owner writes to.

type Terms = ReturnType<typeof terms>;
export const leadChanged = (was: Terms, now: Terms) =>
  (was.id === now.id ? accountsChanged([was], [now]) : `the Lead’s account, from ${was.name} to ${now.name}`);

/** Without one, only what an earlier Lead wrote is left. */
export const theLead = (project: Project["id"], lead: Lead | undefined): Partner => ({
  is: "Lead", talk: paths.read.leadTalk(project), answers: paths.read.leadTalk(project), log: paths.read.leadLog(project),
  atWork: lead?.status === "working", run: lead?.run, needsReview: lead?.needsReview ?? false,
});

/** One sentence for each button that starts the Lead. */
export function Starts({ account }: { account: Account }) {
  return <p className="text-muted-foreground">This starts an agent, the Lead, on the account <Inert text={account.name} />. Who pays: <Inert text={account.pays} /></p>;
}

/** Sends a message to the Lead, or without a text only starts it for those that have no answer. */
export function ToLead({ project, paused, lead, talk, written, focus, change, thread, calm = false, next }: {
  project: string; paused: Paused | undefined; lead: Lead; talk: LeadMessage[]; written?: Written; focus: string; change: Change; thread?: HandedOver; calm?: boolean; next?: () => void;
}) {
  const account = useAccounts().value?.find((one) => one.id === lead.accountId);
  return (
    <Send to={theLead(project, lead)} talk={talk} paused={paused} {...(written && { written })} focus={focus} change={change} calm={calm} {...(thread && { thread })} {...(next && { next })} off={lead.isEnding ? CLEANS_UP : undefined} payer={{
      account,
      facts: { accounts: account ? [terms(account)] : [] },
      // What a start costs is nothing to a message that starts none. Another account is another reader.
      changed: ({ accounts: [was] }, { accounts: [now] }, starts) => (!was || !now || !starts && was.id === now.id ? undefined : leadChanged(was, now)),
      of: ({ accounts: [was] }) => was,
    }}>
      {account && <Starts account={account} />}
    </Send>
  );
}
