import { useId } from "react";
import * as paths from "../api/paths.ts";
import type { Lead, LeadMessage, Project } from "../api/types.ts";
import { Composer, Tool, useWritten } from "../talk/Composer.tsx";
import { Conversation } from "../talk/Conversation.tsx";
import { Inert } from "../text/Text.tsx";
import { Missing, Title, Wait, WaitPage } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useChange, useRead } from "../ui/use.ts";
import { toLead, Starts, theLead } from "./LeadRun.tsx";
import { useAccounts } from "./Limit.tsx";
import { TALK } from "./Threads.tsx";

/** Where the owner and the Lead of a project write to each other. What the Lead writes is a word and decides nothing. */
export function LeadTalkPage({ id }: { id: string }) {
  const projects = useRead(paths.read.projects);
  return (
    <WaitPage of={projects} name="project">
      {(projects) => {
        const project = projects.find((one) => one.id === id);
        if (!project) return <Missing title="This project does not exist" />;
        return (
          <div className={TALK}>
            <p className="text-sm"><a className="text-primary" href={href(["projects", id])}><Inert text={project.name} /></a></p>
            <Title name={`The Lead of ${project.name}`} className="pb-3 font-sans text-lg font-semibold tracking-normal">The Lead of <Inert text={project.name} /></Title>
            <WithLead project={project} />
          </div>
        );
      }}
    </WaitPage>
  );
}

/** The conversation alone, for the page and for a panel beside another one. What it stands in is a column that is as high as it can be. */
export function WithLead({ project }: { project: Project }) {
  const { id, lead } = project;
  const talk = useRead(paths.read.leadTalk(id));
  const accounts = useAccounts().value;
  return (
    <Wait of={talk} what="what was said">
      {(talk) => (
        <Conversation key={id} to={theLead(id, lead)} talk={talk} accounts={accounts} project={id}
          foot={lead ? <Reply project={project} lead={lead} talk={talk} /> : <p>This project has no Lead. <a className="text-primary" href={href(["projects", id])}>Choose one</a>, and then you can write to it.</p>} />
      )}
    </Wait>
  );
}

function Reply({ project, lead, talk }: { project: Project; lead: Lead; talk: LeadMessage[] }) {
  const written = useWritten(`lead ${project.id}`);
  const change = useChange(undefined, true);
  // The same conversation can stand on the page and beside it.
  const field = useId();
  const account = useAccounts().value?.find((one) => one.id === lead.accountId);
  return (
    <Composer to={theLead(project.id, lead)} talk={talk} written={written} id={field} label="Write to the Lead" placeholder="Ask the Lead…" change={change} {...toLead(project.paused, lead, account)}
      tools={<><LeadTool project={project.id} lead={lead} />{project.paused && <span>The project is paused.</span>}</>} />
  );
}

/** Its account is a setting of the project, so here one only sees it. */
export function LeadTool({ project, lead }: { project: string; lead: Lead }) {
  const account = useAccounts().value?.find((one) => one.id === lead.accountId);
  return (
    <Tool account={account} asks={lead.asks} who="Lead">
      {account && <Starts account={account} />}
      <p><a className="text-primary" href={href(["projects", project])}>Change the Lead</a></p>
    </Tool>
  );
}
