import { useEffect, useId } from "react";
import * as paths from "../api/paths.ts";
import { together } from "../api/host.ts";
import type { Account, Lead, LeadMessage, Paused, Project } from "../api/types.ts";
import { PanelTitle } from "../frame/SidePanel.tsx";
import { Inert } from "../text/Text.tsx";
import { Missing, Title, Wait, WaitPage } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useChange, useRead } from "../ui/use.ts";
import { accountName } from "../ui/words.ts";
import { theLead, ToLead } from "./LeadRun.tsx";
import { useAccounts } from "./Limit.tsx";
import { ListsWait } from "./Proposal.tsx";
import { End, Messages, useWritten, Write } from "./Talk.tsx";

// Where the owner and the Lead of a project write to each other. What the Lead writes is a word and decides nothing.

const useTalk = (id: string) => together({ projects: useRead(paths.read.projects), talk: useRead(paths.read.leadTalk(id)) });

export function LeadTalkPage({ id }: { id: string }) {
  return (
    <WaitPage of={useTalk(id)} name="project">
      {({ projects, talk }) => {
        const project = projects.find((one) => one.id === id);
        if (!project) return <Missing title="This project does not exist" />;
        return (
          <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
            <div className="grid gap-1">
              <p className="text-sm"><a className="text-primary" href={href(["projects", id])}><Inert text={project.name} /></a></p>
              <Title name={`The Lead of ${project.name}`} className="font-sans text-xl font-bold tracking-normal">The Lead of <Inert text={project.name} /></Title>
            </div>
            <Conversation project={project} talk={talk} />
          </div>
        );
      }}
    </WaitPage>
  );
}

/** The same beside a page of the project or one of its tasks. */
export function LeadPanel({ id }: { id: string }) {
  return (
    <Wait of={useTalk(id)} what="the Lead">
      {({ projects, talk }) => {
        const project = projects.find((one) => one.id === id);
        return (
          <>
            <PanelTitle name={project ? `The Lead of ${project.name}` : "Not found"}>{project ? <>The Lead of <Inert text={project.name} /></> : "This project does not exist"}</PanelTitle>
            {project && <div className="grid grid-cols-[minmax(0,1fr)] gap-5 px-4 pt-3 pb-6"><Conversation project={project} talk={talk} opened /></div>}
          </>
        );
      }}
    </Wait>
  );
}

function Conversation({ project: { id, lead, paused }, talk, opened = false }: { project: Project; talk: LeadMessage[]; opened?: boolean }) {
  const accounts = useAccounts().value;
  return (
    <>
      {lead && <Now lead={lead} accounts={accounts} project={id} />}
      <Messages to={theLead(id, lead)} talk={talk} accounts={accounts} />
      <ListsWait project={id} />
      {lead ? <WriteToIt project={id} paused={paused} lead={lead} talk={talk} opened={opened} />
        : <p>This project has no Lead. <a className="text-primary" href={href(["projects", id])}>Choose one on the project’s page</a>, and then you can write to it.</p>}
      <End ready={accounts !== undefined} />
    </>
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

/** In a panel that the owner just `opened`, the field takes the focus from it. */
function WriteToIt({ project, paused, lead, talk, opened }: { project: string; paused: Paused | undefined; lead: Lead; talk: LeadMessage[]; opened: boolean }) {
  const written = useWritten(`lead ${project}`);
  const change = useChange(undefined, true);
  // The same conversation can stand on the page and beside it.
  const field = useId();
  useEffect(() => {
    if (opened && document.activeElement?.matches("[data-panel]")) document.getElementById(field)?.focus({ preventScroll: true });
  }, [opened, field]);
  return (
    <Write to={theLead(project, lead)} talk={talk} written={written} change={change} id={field} label="Give the Lead work, or ask it something">
      <ToLead project={project} paused={paused} lead={lead} talk={talk} written={written} focus={field} change={change} />
    </Write>
  );
}
