import { useEffect } from "react";
import { cn } from "cn";
import * as paths from "../api/paths.ts";
import type { Project } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { plain } from "../text/inert.ts";
import { arrive } from "../ui/focus.ts";
import { Missing, Title, Wait, WaitPage } from "../ui/parts.tsx";
import { go, href, openPanel, opensElsewhere } from "../ui/route.ts";
import { useChange, useHost, useRead } from "../ui/use.ts";
import { NoLead, WISH } from "./HandOver.tsx";
import { theLead, ToLead } from "./LeadRun.tsx";
import { useAccounts } from "./Limit.tsx";
import { beginForm } from "./NewTask.tsx";
import { useWish, Write } from "./Talk.tsx";

// A new task is one wish. The Lead of its project makes a list of tasks of it, and none is there before the owner accepts them.
// See docs/decisions/003-dispatch.md.

const ASK = "new task";

export function NewTaskPage({ projectId }: { projectId: string }) {
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(projects) => {
        const project = projects.find((one) => one.id === projectId);
        if (!project) return <Missing title="This project does not exist" />;
        return (
          <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-4 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
            <Title name="New task" focus={false} className="font-sans text-xl font-bold tracking-normal">New task</Title>
            <Ask project={project} projects={projects} pick={(id) => go(href(["projects", id, "new"]), { replace: true })} />
          </div>
        );
      }}
    </WaitPage>
  );
}

/** What the owner writes here stays when they `pick` another project. After it was sent they see what the Lead makes of it. On Home it is one field among other things, and the Lead opens beside them. */
export function Ask({ project, projects, pick, home = false }: { project: Project; projects: Project[]; pick: (project: string) => void; home?: boolean }) {
  const { id, lead, paused } = project;
  const host = useHost();
  const accounts = useAccounts().value;
  const said = useRead(paths.read.leadTalk(id));
  const wish = useWish(ASK);
  const written = wish.to(id);
  const change = useChange(undefined, true);
  // What was sent went to one project. Until its end is known there is no other one. Without a Lead it cannot be sent again.
  const under = projects.find((one) => one.id === wish.open?.project && one.lead)?.id;
  useEffect(() => { if (under !== undefined && under !== id) pick(under); }, [under, id, pick]);
  useEffect(() => { if (!home) arrive(document.getElementById(WISH)); }, [home]);
  const theirs = () => (home ? openPanel(`lead.${id}`) : go(href(["projects", id], { panel: `lead.${id}` })));
  // Before there is something to send, the button only leads into the field, and Home says nothing about a tap.
  const quiet = home && !written.text && !written.told && !change.busy;
  return (
    <>
      <Write to={theLead(id, lead)} talk={said.value ?? []} apart={id} written={written} change={change} id={WISH} label="What should be done?" look={home ? "box" : "page"} done={theirs} beside={
        <select aria-label="Project" className={cn("min-h-8.5 w-auto max-w-full py-1 touch:min-h-touch", home && "border-0 bg-transparent px-2 text-sm font-semibold text-muted-foreground hover:bg-hover")} disabled={change.busy || under !== undefined} value={id} onChange={(event) => pick(event.target.value)}>
          {projects.map((one) => <option key={one.id} value={one.id}>{plain(one.name)}</option>)}
        </select>
      }>
        {quiet ? <Button variant="outline" className="order-last" onClick={() => document.getElementById(WISH)?.focus()}>Send</Button>
          : lead ? <Wait of={said} what="what you and the Lead wrote">{(talk) => <ToLead key={id} project={id} paused={paused} lead={lead} talk={talk} written={written} focus={WISH} change={change} calm next={theirs} />}</Wait>
          : <NoLead key={id} project={project} accounts={accounts} />}
      </Write>
      {!home && <p><a className="text-primary" href={href(["projects", id, "write"])} onClick={(event) => {
        if (!opensElsewhere(event) && written.told === undefined && wish.text && beginForm(host, id, wish.text)) wish.set(undefined);
      }}>Write it myself</a></p>}
    </>
  );
}
