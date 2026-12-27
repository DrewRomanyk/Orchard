import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "cn";
import * as paths from "../api/paths.ts";
import type { Project } from "../api/types.ts";
import { buttonVariants } from "../components/button.tsx";
import { LeadSign, leadTitle } from "../frame/Glyph.tsx";
import { PanelLink } from "../frame/SidePanel.tsx";
import type { LeadIs } from "../frame/state.ts";
import { Composer, Field, useWish, useWritten, type Written } from "../talk/Composer.tsx";
import { plain } from "../text/inert.ts";
import { LeadFace } from "../text/Text.tsx";
import { arrive } from "../ui/focus.ts";
import { Missing, Title, Wait, WaitPage } from "../ui/parts.tsx";
import { go, href, openPanel, opensElsewhere, usePlace } from "../ui/route.ts";
import { useChange, useHandsOver, useHost, useRead, type Change } from "../ui/use.ts";
import { Also, NoLead, WISH } from "./HandOver.tsx";
import { theLead, toLead } from "./LeadRun.tsx";
import { LeadTool } from "./LeadTalk.tsx";
import { useAccounts } from "./Limit.tsx";
import { beginForm } from "./NewTask.tsx";

// A new task is one wish. The Lead of its project makes a list of tasks of it, and none is there before the owner accepts them.
// See docs/decisions/003-dispatch.md.

export const ASK = "new task";

export function NewTaskPage({ projectId }: { projectId: string }) {
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(projects) => {
        const project = projects.find((one) => one.id === projectId);
        if (!project) return <Missing title="This project does not exist" />;
        return (
          <div className="mx-auto grid w-full max-w-[calc(var(--col-reading)+2*var(--gutter))] grid-cols-[minmax(0,1fr)] content-start gap-4 px-(--gutter) pt-4 pb-16 font-sans text-base sm:pt-7">
            <Title name="New task" focus={false} className="sr-only">New task</Title>
            <Ask project={project} projects={projects} pick={(id) => go(href(["projects", id, "new"]), { replace: true })} />
          </div>
        );
      }}
    </WaitPage>
  );
}

/** What the owner writes here stays when they `pick` another project. After it was sent they see what the Lead makes of it. An empty project asks for its `first` task on its own page, where the Lead opens beside it. */
export function Ask({ project, projects, pick, first = false }: { project: Project; projects: Project[]; pick: (project: string) => void; first?: boolean }) {
  const { id } = project;
  const host = useHost();
  const wish = useWish(ASK);
  const written = wish.to(id);
  const change = useChange(undefined, true);
  // What was sent went to one project. Until its end is known there is no other one. Without a Lead it cannot be sent again.
  const under = projects.find((one) => one.id === wish.open?.project && one.lead)?.id;
  useEffect(() => { if (under !== undefined && under !== id) pick(under); }, [under, id, pick]);
  useEffect(() => { if (!first) arrive(document.getElementById(WISH)); }, [first]);
  const theirs = () => (first ? openPanel(`lead.${id}`) : go(href(["projects", id], { panel: `lead.${id}` })));
  const where = (
    <select aria-label="Project" className="min-h-8.5 w-auto max-w-full rounded-md border-0 bg-transparent px-2 py-1 text-sm font-semibold text-muted-foreground hover:bg-hover touch:min-h-touch" disabled={change.busy || under !== undefined} value={id} onChange={(event) => pick(event.target.value)}>
      {projects.map((one) => <option key={one.id} value={one.id}>{plain(one.name)}</option>)}
    </select>
  );
  return (
    <>
      <ToTheLead project={project} label={first ? "Describe it" : "What should be done?"} without="Write what you want first." written={written} change={change} quiet={first && !written.text} next={theirs} tools={first ? undefined : where} />
      {!first && <p><a className="text-primary" href={href(["projects", id, "write"])} onClick={(event) => {
        if (!opensElsewhere(event) && written.told === undefined && wish.text && beginForm(host, id, wish.text)) wish.set(undefined);
      }}>Write it myself</a></p>}
    </>
  );
}

/** One field to the Lead, on a page that is not its conversation. `quiet` as long as nobody needs to know more. */
function ToTheLead({ project, label, without, written, change, quiet, next, tools }: {
  project: Project; label: string; without: string; written: Written; change: Change; quiet: boolean; next: () => void; tools?: ReactNode;
}) {
  const { id, lead, paused } = project;
  const accounts = useAccounts().value;
  const said = useRead(paths.read.leadTalk(id));
  const talk = said.value;
  const nothing = useRef<HTMLButtonElement>(null);
  const field = { id: WISH, label, placeholder: label, written };
  // Before what was said is here, nobody knows what the Lead gets with it.
  const account = talk && accounts?.find((one) => one.id === lead?.accountId);
  if (lead && (talk || !said.refusal)) return (
    <>
      {talk && !quiet && <Also project={id} talk={talk} />}
      <Composer {...field} to={theLead(id, lead)} talk={talk} change={change} without={without} done={next} next={next} {...toLead(paused, lead, account)} tools={<>{tools}<LeadTool project={project} lead={lead} /></>} />
    </>
  );
  return (
    <BeforeTheLead>
      <Field {...field} busy={false} tap={nothing} tools={tools}>{null}</Field>
      {lead ? <Wait of={said} what="what you and the Lead wrote">{() => null}</Wait> : !quiet && <NoLead key={id} project={project} accounts={accounts} />}
    </BeforeTheLead>
  );
}

/** Once the Lead is there, its field takes the place of the one in here, and the owner can be writing in that. */
function BeforeTheLead({ children }: { children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  useHandsOver(box, WISH);
  return <section ref={box} aria-label="Write to the Lead" className="grid grid-cols-[minmax(0,1fr)] gap-4">{children}</section>;
}

/** At the bottom of a page of work. What one writes here is the same as in the panel of the Lead, so it goes while that is open. */
export function AskLead({ project }: { project: Project }) {
  const { query } = usePlace();
  const written = useWritten(`lead ${project.id}`);
  const change = useChange(undefined, true);
  const panel = `lead.${project.id}`;
  if (query.get("panel") === panel) return null;
  return (
    <div className="sticky bottom-0 z-2 mt-auto grid grid-cols-[minmax(0,1fr)] gap-2 bg-background pt-2 pb-4">
      <ToTheLead project={project} label={`Ask the Lead of ${plain(project.name)}`} without="Write your message first." written={written} change={change} quiet={!written.text} next={() => openPanel(panel)} />
    </div>
  );
}

/** The Lead is one tap away, beside the page. */
export const LeadButton = ({ project, is }: { project: string; is: LeadIs }) => (
  <PanelLink panel={`lead.${project}`} title={leadTitle(is)} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "border-border text-foreground no-underline aria-[current]:bg-accent touch:min-h-touch")}><LeadFace asks={false} className="size-5" />Lead<LeadSign is={is} /></PanelLink>
);
