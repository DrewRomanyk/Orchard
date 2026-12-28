import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { cn } from "cn";
import * as paths from "../api/paths.ts";
import type { Project } from "../api/types.ts";
import { buttonVariants } from "../components/button.tsx";
import { LeadSign, leadTitle } from "../frame/Glyph.tsx";
import { PanelLink, useLeadOpen } from "../frame/SidePanel.tsx";
import type { LeadIs } from "../frame/state.ts";
import { Composer, Field, useWish, useWritten, type Written } from "../talk/Composer.tsx";
import { plain } from "../text/inert.ts";
import { LeadFace } from "../text/Text.tsx";
import { arrive } from "../ui/focus.ts";
import { Missing, Title, Wait, WaitPage } from "../ui/parts.tsx";
import { go, href, openPanel, opensElsewhere, usePlace } from "../ui/route.ts";
import { useChange, useHandsOver, useHost, useRead, type Change } from "../ui/use.ts";
import { aboutPlace, leadPanel, type Thing } from "./about.ts";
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

/** What the owner writes here stays when they `pick` another project. After it was sent they see what the Lead makes of it. */
function Ask({ project, projects, pick }: { project: Project; projects: Project[]; pick: (project: string) => void }) {
  const { id } = project;
  const host = useHost();
  const wish = useWish(ASK);
  const written = wish.to(id);
  const change = useChange(undefined, true);
  // What was sent went to one project. Until its end is known there is no other one. Without a Lead it cannot be sent again.
  const under = projects.find((one) => one.id === wish.open?.project && one.lead)?.id;
  useEffect(() => { if (under !== undefined && under !== id) pick(under); }, [under, id, pick]);
  useEffect(() => arrive(document.getElementById(WISH)), []);
  const theirs = () => go(href(["projects", id], { panel: leadPanel(id) }));
  const where = (
    <select aria-label="Project" className="min-h-8.5 w-auto max-w-full rounded-md border-0 bg-transparent px-2 py-1 text-sm font-semibold text-muted-foreground hover:bg-hover touch:min-h-touch" disabled={change.busy || under !== undefined} value={id} onChange={(event) => pick(event.target.value)}>
      {projects.map((one) => <option key={one.id} value={one.id}>{plain(one.name)}</option>)}
    </select>
  );
  return (
    <>
      <ToTheLead project={project} label="What should be done?" without="Write what you want first." written={written} change={change} quiet={false} next={theirs} tools={where} />
      <p><a className="text-primary" href={href(["projects", id, "write"])} onClick={(event) => {
        if (!opensElsewhere(event) && written.told === undefined && wish.text && beginForm(host, id, wish.text)) wish.set(undefined);
      }}>Write it myself</a></p>
    </>
  );
}

/** One field to the Lead, on a page that is not its conversation. `quiet` as long as nobody needs to know more. */
function ToTheLead({ project, label, without, written, change, quiet, next, back, tools }: {
  project: Project; label: string; without: string; written: Written; change: Change; quiet: boolean; next: () => void; back?: (about: Thing) => void; tools?: ReactNode;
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
      <Composer {...field} to={theLead(id, lead)} talk={talk} change={change} without={without} next={next} {...(back && { back })} {...toLead(paused, lead, account)} tools={<>{tools}<LeadTool project={project} lead={lead} /></>} />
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

/** The field of the Lead's panel on a page of work. What one writes in one is there in the other. */
export function LeadField({ project, label }: { project: Project; label: string }) {
  const written = useWritten(`lead ${project.id}`);
  const change = useChange(undefined, true);
  return <ToTheLead project={project} label={label} without="Write your message first." written={written} change={change} quiet={!written.text} next={() => openPanel(leadPanel(project.id))} back={(about) => openPanel(leadPanel(project.id, about))} />;
}

/** At the bottom of a page of work, until the panel of the Lead is open. */
export function AskLead({ project }: { project: Project }) {
  return !useLeadOpen(project.id) && (
    <div data-writes className="sticky bottom-0 z-2 mt-auto grid grid-cols-[minmax(0,1fr)] gap-2 bg-background pt-2 pb-4">
      <LeadField project={project} label={`Ask the Lead of ${plain(project.name)}`} />
    </div>
  );
}

/** The Lead is one tap away, beside the page. */
export function LeadButton({ project, is, about, className }: { project: string; is: LeadIs; about?: Thing; className?: string }) {
  // Beside a panel the name of the page needs the room.
  const narrow = usePlace().query.has("panel");
  return <PanelLink panel={leadPanel(project, about)} open={useLeadOpen(project)} title={leadTitle(is)} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "border-border text-foreground no-underline aria-[current]:bg-accent touch:min-h-touch", className)}><LeadFace asks={false} className="size-5" /><span className={narrow ? "sr-only" : undefined}>Lead</span><LeadSign is={is} /></PanelLink>;
}

/** Opens the Lead beside the page to talk about this, which decides nothing. From what stands `beside` another page already, it opens the task with it. */
export function TalkAbout({ project, about, beside, children = "Talk to the Lead about it", ...rest }: Omit<ComponentProps<typeof PanelLink>, "panel" | "about"> & { project: string; about: Thing; beside?: true | undefined }) {
  const props = { className: "inline-flex min-h-8 items-center justify-self-start text-primary touch:min-h-touch", ...rest };
  const panel = leadPanel(project, about);
  const [path, params] = aboutPlace(about);
  return beside ? <a {...props} href={href(path, { ...params, panel })}>{children}</a> : <PanelLink {...props} panel={panel}>{children}</PanelLink>;
}
