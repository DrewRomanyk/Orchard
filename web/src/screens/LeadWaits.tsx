import { useLayoutEffect } from "react";
import * as paths from "../api/paths.ts";
import type { Lead, LeadMessage, Project, WriteToLead } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Quote, Wait } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useConfirmed, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useRead } from "../ui/use.ts";
import { accountName } from "../ui/words.ts";
import { askingFirst, Kept } from "./AskAgain.tsx";
import { notReady, terms } from "./facts.ts";
import { LastRun, leadChanged, LOOK_FIRST, LookedAt, ranAs, Starts } from "./LeadRun.tsx";
import { Limit, useAccounts } from "./Limit.tsx";
import { Above, Line } from "./Needs.tsx";
import { Through } from "./Plugins.tsx";

/** A message that the Lead gets only after a tap of the owner, as a row under "Needs you". The Host's inbox says which project has one. */
export function LeadWaits({ id, project }: { id: string; project: Project | undefined }) {
  const talk = useRead(paths.read.leadTalk(id));
  const accounts = useAccounts().value;
  const lead = project?.lead;
  const waits = talk.value?.filter((one) => one.state !== undefined && one.state !== "answered") ?? [];
  const last = waits.at(-1);
  // The row goes by itself once the Lead starts, also from another window. The focus does not go with it.
  useLayoutEffect(() => () => {
    if (document.getElementById(`l-${id}`)?.closest("tr")?.contains(document.activeElement)) focusOn("title");
  }, [id]);
  return (
    <Line id={`l-${id}`} to={href(["projects", id])} where={project?.name} name="Project Lead" state="start" {...(waits[0] && { at: waits[0].at })}
      title={project ? <>Your message to the Lead of “<Inert text={project.name} />” waits.</> : "Your message to the Lead waits."}>
      {lead && <p className="text-sm">Start the Lead with <Inert text={accountName(accounts, lead.accountId)} /> to get an answer.</p>}
      {last && <p className="line-clamp-3 text-sm text-muted-foreground">{waits.length > 1 ? `The last of ${waits.length} that wait: ` : "You wrote: "}<Quote text={last.text} /></p>}
      <Above>
        {lead ? <Wait of={talk} what="your message">{(all) => <StartLead project={id} lead={lead} talk={all} focus="title" />}</Wait> : null}
      </Above>
    </Line>
  );
}

/** Starts the Lead for the messages that have no answer. A message itself starts nothing, because each start is a tap of the owner. */
function StartLead({ project, lead, talk, focus }: { project: string; lead: Lead; talk: LeadMessage[]; focus: string }) {
  const change = useChange();
  const account = useAccounts().value?.find((one) => one.id === lead.accountId);
  const { run } = lead;
  // The inbox can be ahead of the project, which still says that the Lead is at work. That is nothing to decide on.
  const shown = useShown(account && lead.status !== "working" && {
    lead: terms(account), needsReview: lead.needsReview, working: lead.status === "working", newest: talk.at(-1)?.n ?? 0, run: ranAs(run),
  }, {
    lead: leadChanged, needsReview: "whether you have to look at the Lead’s log", working: "whether the Lead is at work",
    newest: "what you and the Lead wrote", run: "the last run of the Lead",
  });
  const [reviewed, setReviewed] = useConfirmed(shown);
  const off = account && notReady(account) ? notReady(account) : lead.needsReview && !reviewed ? LOOK_FIRST : undefined;
  return (
    <>
      {account && <Starts account={account} />}
      {lead.needsReview ? <LookedAt project={project} run={run} checked={reviewed} changed={shown.changed.length > 0} onTick={setReviewed} /> : lead.status !== "working" && <LastRun run={run} />}
      {account && <Through account={account} who="Lead" />}
      {account && <Limit account={account} />}
      {account && <Kept account={account} />}
      <Act change={change} shown={shown} off={off} {...askingFirst(account)} onAct={(was) =>
        void change.send<LeadMessage[], WriteToLead>(paths.leadTalk(project), {
          accountId: was.lead.id, generation: was.run?.generation ?? 0, working: was.working, newest: was.newest, reviewed,
        }, { say: "The Lead has started and gets your message", shows: paths.read.leadTalk(project), focus })}>
        {account?.limit ? <>Try anyway with <Inert text={account.name} /></> : "Start the Lead"}
      </Act>
    </>
  );
}
