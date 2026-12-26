import { useEffect, useRef } from "react";
import * as paths from "../api/paths.ts";
import type { Project } from "../api/types.ts";
import { Composer, Field, useWish } from "../talk/Composer.tsx";
import { plain } from "../text/inert.ts";
import { arrive } from "../ui/focus.ts";
import { Missing, Title, Wait, WaitPage } from "../ui/parts.tsx";
import { go, href, openPanel, opensElsewhere } from "../ui/route.ts";
import { useChange, useHost, useRead } from "../ui/use.ts";
import { Also, NoLead, WISH } from "./HandOver.tsx";
import { theLead, toLead } from "./LeadRun.tsx";
import { LeadTool } from "./LeadTalk.tsx";
import { useAccounts } from "./Limit.tsx";
import { beginForm } from "./NewTask.tsx";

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
  const talk = said.value;
  const wish = useWish(ASK);
  const written = wish.to(id);
  const change = useChange(undefined, true);
  const nothing = useRef<HTMLButtonElement>(null);
  // What was sent went to one project. Until its end is known there is no other one. Without a Lead it cannot be sent again.
  const under = projects.find((one) => one.id === wish.open?.project && one.lead)?.id;
  useEffect(() => { if (under !== undefined && under !== id) pick(under); }, [under, id, pick]);
  useEffect(() => { if (!home) arrive(document.getElementById(WISH)); }, [home]);
  const theirs = () => (home ? openPanel(`lead.${id}`) : go(href(["projects", id], { panel: `lead.${id}` })));
  const where = (
    <select aria-label="Project" className="min-h-8.5 w-auto max-w-full border-0 bg-transparent px-2 py-1 text-sm font-semibold text-muted-foreground hover:bg-hover touch:min-h-touch" disabled={change.busy || under !== undefined} value={id} onChange={(event) => pick(event.target.value)}>
      {projects.map((one) => <option key={one.id} value={one.id}>{plain(one.name)}</option>)}
    </select>
  );
  const field = { id: WISH, label: "What should be done?", placeholder: "What should be done?", written };
  // Before what was said is here, nobody knows what the Lead gets with it.
  const account = talk && accounts?.find((one) => one.id === lead?.accountId);
  return (
    <>
      {lead && (talk || !said.refusal) ? (
        <>
          {talk && (!home || written.text) && <Also project={id} talk={talk} />}
          <Composer {...field} to={theLead(id, lead)} talk={talk ?? []} change={change} without="Write what you want first." done={theirs} next={theirs} {...toLead(paused, lead, account)} tools={<>{where}<LeadTool project={project} lead={lead} /></>} />
        </>
      ) : (
        <section aria-label="Write to the Lead" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <Field {...field} busy={false} tap={nothing} tools={where}>{null}</Field>
          {lead ? <Wait of={said} what="what you and the Lead wrote">{() => null}</Wait>
            : (!home || written.text) && <NoLead key={id} project={project} accounts={accounts} />}
        </section>
      )}
      {!home && <p><a className="text-primary" href={href(["projects", id, "write"])} onClick={(event) => {
        if (!opensElsewhere(event) && written.told === undefined && wish.text && beginForm(host, id, wish.text)) wish.set(undefined);
      }}>Write it myself</a></p>}
    </>
  );
}
