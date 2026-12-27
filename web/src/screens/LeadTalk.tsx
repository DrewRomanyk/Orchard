import { useEffect, useId } from "react";
import * as paths from "../api/paths.ts";
import type { Lead, LeadMessage, Project } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { ChevronDown } from "../components/icons.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../components/popover.tsx";
import { PanelTitle } from "../frame/SidePanel.tsx";
import { Composer, Known, Note, Tool, useWritten } from "../talk/Composer.tsx";
import { Agent } from "../talk/Agent.tsx";
import { Conversation } from "../talk/Conversation.tsx";
import { nextAs } from "../talk/models.ts";
import { Inert } from "../text/Text.tsx";
import { arrive } from "../ui/focus.ts";
import { Missing, Title, Wait, WaitPage } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useChange, useRead } from "../ui/use.ts";
import { NotListed } from "./AgentLine.tsx";
import { toLead, Starts, theLead } from "./LeadRun.tsx";
import { useAccounts } from "./Limit.tsx";
import { ListsWait } from "./Proposal.tsx";
import { TALK } from "./Threads.tsx";

// Where the owner and the Lead of a project write to each other. What the Lead writes is a word and decides nothing.

export function LeadTalkPage({ id }: { id: string }) {
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(projects) => {
        const project = projects.find((one) => one.id === id);
        if (!project) return <Missing title="This project does not exist" />;
        return (
          <div className={TALK}>
            <Title name={`The Lead of ${project.name}`} focus={!project.lead} className="sr-only">The Lead of <Inert text={project.name} /></Title>
            <WithLead project={project} />
          </div>
        );
      }}
    </WaitPage>
  );
}

/** The same beside a page of the project or one of its tasks. */
export function LeadPanel({ id }: { id: string }) {
  return (
    <Wait of={useRead(paths.read.projects)} what="the Lead">
      {(projects) => {
        const project = projects.find((one) => one.id === id);
        if (!project) return <PanelTitle name="Not found">This project does not exist</PanelTitle>;
        return (
          <div className="flex grow flex-col">
            <PanelTitle name={`The Lead of ${project.name}`}>The Lead of <Inert text={project.name} /></PanelTitle>
            <div className="mx-auto flex w-full max-w-[calc(var(--col-reading)+2rem)] flex-1 flex-col px-4 pt-3"><WithLead project={project} opened /></div>
          </div>
        );
      }}
    </Wait>
  );
}

/** What it stands in is a column that is as high as it can be. In a panel that the owner just `opened`, the field takes the focus from it. */
function WithLead({ project, opened = false }: { project: Project; opened?: boolean }) {
  const { id, lead } = project;
  const talk = useRead(paths.read.leadTalk(id));
  const accounts = useAccounts().value;
  return (
    <Wait of={talk} what="what was said">
      {(talk) => (
        <Conversation key={id} to={theLead(id, lead)} talk={talk} accounts={accounts} project={id} foot={
          <>
            <ListsWait project={id} />
            {lead ? <Reply project={project} lead={lead} talk={talk} opened={opened} />
              : <p>This project has no Lead. <a className="text-primary" href={href(["projects", id, "settings"])}>Choose one in the project’s settings</a>, and then you can write to it.</p>}
          </>
        } />
      )}
    </Wait>
  );
}

function Reply({ project, lead, talk, opened }: { project: Project; lead: Lead; talk: LeadMessage[]; opened: boolean }) {
  const written = useWritten(`lead ${project.id}`);
  const change = useChange(undefined, true);
  // The same conversation can stand on the page and beside it.
  const field = useId();
  const account = useAccounts().value?.find((one) => one.id === lead.accountId);
  useEffect(() => {
    if (opened) {
      if (document.activeElement?.matches("[data-panel]")) document.getElementById(field)?.focus({ preventScroll: true });
    } else arrive(document.getElementById(field));
  }, [opened, field]);
  return (
    <Composer to={theLead(project.id, lead)} talk={talk} written={written} id={field} label="Write to the Lead" placeholder="Ask the Lead…" change={change} {...toLead(project.paused, lead, account)}
      tools={<LeadTool project={project} lead={lead} />} />
  );
}

/** Its account is a setting of the project, so here one only sees it. */
export function LeadTool({ project: { id, paused }, lead }: { project: Project; lead: Lead }) {
  const account = useAccounts().value?.find((one) => one.id === lead.accountId);
  return (
    <>
      <Tool account={account}>
        <Popover>
          <PopoverTrigger render={<Button variant="ghost" size="sm" className="min-w-0 font-normal text-muted-foreground" />}>
            <span className="sr-only">Who answers: </span>
            <span className="min-w-0 truncate">{account ? <Agent account={account} of={nextAs(lead.asks)} /> : "The Lead"}</span>
            <ChevronDown />
          </PopoverTrigger>
          <PopoverContent aria-label="Who answers" className="grid w-[calc(100vw-1rem)] grid-cols-[minmax(0,1fr)] gap-2 p-3 text-sm sm:w-96">
            {account && <><Starts account={account} /><Known account={account} who="Lead" /></>}
            <p><a className="text-primary" href={href(["projects", id, "settings"])}>Change the Lead</a></p>
          </PopoverContent>
        </Popover>
        {account && lead.status !== "working" && <NotListed brief account={account} asks={lead.asks} />}
      </Tool>
      {paused && <Note of="pause">The project is paused.</Note>}
    </>
  );
}
