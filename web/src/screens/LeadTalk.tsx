import * as paths from "../api/paths.ts";
import { together } from "../api/host.ts";
import type { Account, Lead, LeadMessage, Paused } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Missing, Title, WaitPage } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useChange, useRead } from "../ui/use.ts";
import { accountName } from "../ui/words.ts";
import { theLead, ToLead } from "./LeadRun.tsx";
import { useAccounts } from "./Limit.tsx";
import { End, Messages, useWritten, Write } from "./Talk.tsx";

/** Where the owner and the Lead of a project write to each other. What the Lead writes is a word and decides nothing. */
export function LeadTalkPage({ id }: { id: string }) {
  const [projects, talk] = [useRead(paths.read.projects), useRead(paths.read.leadTalk(id))];
  const accounts = useAccounts().value;
  return (
    <WaitPage of={together({ projects, talk })} name="project">
      {({ projects, talk }) => {
        const project = projects.find((one) => one.id === id);
        if (!project) return <Missing title="This project does not exist" />;
        const { lead } = project;
        return (
          <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
            <div className="grid gap-1">
              <p className="text-sm"><a className="text-primary" href={href(["projects", id])}><Inert text={project.name} /></a></p>
              <Title name={`The Lead of ${project.name}`} className="font-sans text-xl font-bold tracking-normal">The Lead of <Inert text={project.name} /></Title>
              {lead && <Now lead={lead} accounts={accounts} project={id} />}
            </div>
            <Messages key={id} to={theLead(id, lead)} talk={talk} accounts={accounts} />
            {lead ? <WriteToIt project={id} paused={project.paused} lead={lead} talk={talk} />
              : <p>This project has no Lead. <a className="text-primary" href={href(["projects", id])}>Choose one on the project’s page</a>, and then you can write to it.</p>}
            <End ready={accounts !== undefined} />
          </div>
        );
      }}
    </WaitPage>
  );
}

function Now({ lead, accounts, project }: { lead: Lead; accounts: Account[] | undefined; project: string }) {
  return (
    <p className="text-muted-foreground">
      {lead.status === "working" ? <span className="font-semibold text-working">At work</span> : "Not at work"}. Its account is <Inert text={accountName(accounts, lead.accountId)} />.{" "}
      <a className="text-primary" href={href(["projects", project])}>Its log and its settings</a>
    </p>
  );
}

const FIELD = "to-lead";

function WriteToIt({ project, paused, lead, talk }: { project: string; paused: Paused | undefined; lead: Lead; talk: LeadMessage[] }) {
  const written = useWritten(`lead ${project}`);
  const change = useChange(undefined, true);
  return (
    <Write to={theLead(project, lead)} talk={talk} written={written} change={change} id={FIELD} label="Give the Lead work, or ask it something">
      <ToLead project={project} paused={paused} lead={lead} talk={talk} written={written} focus={FIELD} change={change} />
    </Write>
  );
}
