import * as paths from "../api/paths.ts";
import type { Account, Lead, LeadMessage, Paused, Project } from "../api/types.ts";
import { CLEANS_UP, Send, type Answers, type Payer } from "../talk/Composer.tsx";
import { Inert } from "../text/Text.tsx";
import { useChange } from "../ui/use.ts";
import { accountsChanged, terms } from "./facts.ts";
import { Limit, useAccounts } from "./Limit.tsx";

// The Lead of a project, as whom the owner writes to.

type Terms = ReturnType<typeof terms>;
export const leadChanged = (was: Terms, now: Terms) =>
  (was.id === now.id ? accountsChanged([was], [now]) : `the Lead’s account, from ${was.name} to ${now.name}`);

/** Without one, only what an earlier Lead wrote is left. */
export const theLead = (project: Project["id"], lead: Lead | undefined): Answers => ({
  is: "Lead", talk: paths.read.leadTalk(project), answers: paths.read.leadTalk(project), log: paths.read.leadLog(project),
  atWork: lead?.status === "working", run: lead?.run, needsReview: lead?.needsReview ?? false, stop: { path: `${paths.project(project)}/lead/stop` },
});

/** One sentence for each button that starts the Lead. */
export function Starts({ account }: { account: Account }) {
  return <p className="text-muted-foreground">This starts an agent, the Lead, on the account <Inert text={account.name} />. Who pays: <Inert text={account.pays} /></p>;
}

/** What sending to the Lead rests on, wherever that is. */
export const toLead = (paused: Paused | undefined, lead: Lead, account: Account | undefined): { paused: Paused | undefined; off: string | undefined; payer: Payer } => ({
  paused, off: lead.isEnding ? CLEANS_UP : undefined,
  payer: {
    account,
    facts: { accounts: account ? [terms(account)] : [] },
    // What a start costs is nothing to a message that starts none. Another account is another reader.
    changed: ({ accounts: [was] }, { accounts: [now] }, starts) => (!was || !now || !starts && was.id === now.id ? undefined : leadChanged(was, now)),
    of: ({ accounts: [was] }) => was,
  },
});

/** Starts the Lead for the messages that wait, where one does not write. */
export function StartLead({ project, paused, lead, talk, focus }: { project: string; paused: Paused | undefined; lead: Lead; talk: LeadMessage[]; focus: string }) {
  const account = useAccounts().value?.find((one) => one.id === lead.accountId);
  const change = useChange();
  return (
    <>
      {account && <Starts account={account} />}
      {account && <Limit account={account} />}
      <Send to={theLead(project, lead)} talk={talk} focus={focus} change={change} {...toLead(paused, lead, account)} />
    </>
  );
}
