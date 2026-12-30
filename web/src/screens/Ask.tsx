import { useEffect, type ComponentProps, type ReactNode } from "react";
import { cn } from "cn";
import { NEW_TASK, WISH_IN } from "../api/kept.ts";
import * as paths from "../api/paths.ts";
import type { Draft, Project } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { LeadSign, leadTitle } from "../frame/Glyph.tsx";
import { PanelLink, useLeadOpen } from "../frame/SidePanel.tsx";
import type { LeadIs } from "../frame/state.ts";
import { useWish, useWritten } from "../talk/Composer.tsx";
import { beside } from "../talk/sent.ts";
import { plain } from "../text/inert.ts";
import { Inert, LeadFace } from "../text/Text.tsx";
import { arriveToWrite } from "../ui/focus.ts";
import { Missing, Title, Wait, WaitPage } from "../ui/parts.tsx";
import { go, href, NEW, openPanel, promptAt, usePlace } from "../ui/route.ts";
import { focusOn, useDemo, useDraft, useHost, useRead } from "../ui/use.ts";
import { ProjectChoice } from "./Choices.tsx";
import { aboutPlace, leadPanel, type Thing } from "./about.ts";
import { AboutDraft, DraftGone, GivenDraft, useLeft } from "./Drafts.tsx";
import { moveWords, ToTheLead, useBegunIn, useStart, WISH, type Where } from "./ToLead.tsx";

// A new task is one wish. The Lead of its project makes a list of tasks of it, and none is there before the owner accepts them.
// See docs/decisions/003-dispatch.md.

const PROJECT = "ask-project";

/** Without a `projectId` the words are for a new project. `draft` is the number of what a connected tool wrote. */
export function NewTaskPage({ projectId, draft }: { projectId?: string; draft: string | null }) {
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(projects) => {
        const project = projects.find((one) => one.id === projectId);
        if (projectId !== undefined && !project && draft === null) return <Missing title="This project does not exist" />;
        const where = projectId === undefined ? NEW : project && { project };
        return draft === null ? <PromptPage><Ask where={where} projects={projects} /></PromptPage> : <WithDraft key={draft} number={Number(draft)} where={where} projects={projects} />;
      }}
    </WaitPage>
  );
}

/** Of everything that begins with the owner's words. */
export const PromptPage = ({ name = "New task", children }: { name?: string; children: ReactNode }) => (
  <div className="mx-auto grid w-full max-w-[calc(var(--col-reading)+2*var(--gutter))] grid-cols-[minmax(0,1fr)] content-start gap-4 px-(--gutter) pt-4 pb-16 font-sans text-base sm:pt-7">
    <Title name={name} focus={false} className="sr-only">{name}</Title>
    {children}
  </div>
);

export function NewProjectPage() {
  const written = useWritten(`${NEW_TASK} for a new project`);
  return (
    <div className="@container mx-auto grid w-full max-w-(--col-reading) grid-cols-[minmax(0,1fr)] content-start gap-4 px-(--gutter) pt-4 pb-16 font-sans text-base sm:pt-7">
      <Title name="New project" className="font-sans text-xl font-bold tracking-tight">New project</Title>
      {useDemo() ? <p>This is a demo, and it works only in its own projects.</p> : <ToTheLead standalone where={NEW} written={written} label="Context for the Lead (optional)" without="Write what you want first."
        next={(project) => go(href(["projects", project], { panel: leadPanel(project) }))} />}
      <a className="flex items-center justify-self-start text-primary touch:min-h-touch" href={promptAt(NEW)}>Say what you want</a>
    </div>
  );
}

/** An address from when the owner could write a task in a form. */
export function ToPrompt({ projectId }: { projectId: string }) {
  useEffect(() => go(promptAt(projectId), { replace: true }), [projectId]);
  return null;
}

const withDraft = (number: number) => `${NEW_TASK} with draft ${number}`;

function WithDraft({ number, where, projects }: { number: number; where: Where; projects: Project[] }) {
  const { said, draft, gone } = useLeft(number);
  const key = withDraft(number);
  const host = useHost();
  const [words, keep] = useDraft<string>(key);
  const [start, keepStart] = useStart(key);
  const own = start?.context ? beside(words ?? "", start.context) : words;
  const { open } = useWish(key);
  // Somebody sent it from here, and the page finds out what became of that.
  const sent = useBegunIn(key) !== undefined || open !== undefined;
  // It was here when the owner came, and its page stays with what they write.
  const stays = draft !== undefined && (!gone || own !== undefined || sent);
  if (stays) return <PromptPage><Ask where={where} projects={projects} draft={{ draft, gone }} /></PromptPage>;
  if (draft?.givenTo !== undefined) return <GivenDraft draft={draft} />;
  if (said.refusal) return (
    <DraftGone>
      {own !== undefined && (
        <section aria-labelledby="kept" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3">
          <h2 id="kept">What you wrote beside it</h2>
          <blockquote className="border-l-3 border-input pl-3.5 whitespace-pre-wrap wrap-anywhere"><Inert text={own} /></blockquote>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => { moveWords(host, key, NEW_TASK); go(promptAt(where === NEW || !where ? NEW : where.project.id)); }}>Use it for a new task</Button>
            <Button variant="outline" onClick={() => { keep(undefined); keepStart(undefined); focusOn("title"); }}>Throw it away</Button>
          </div>
        </section>
      )}
    </DraftGone>
  );
  return <Wait of={said} what="the draft">{() => null}</Wait>;
}

/** What the owner writes here stays when they pick another project. After it was sent they see what the Lead makes of it. */
function Ask({ where, projects, draft: has }: { where: Where; projects: Project[]; draft?: { draft: Draft; gone: boolean } }) {
  const host = useHost();
  const { number, title } = has?.draft ?? {};
  const key = number === undefined ? NEW_TASK : withDraft(number);
  const project = where === NEW ? undefined : where?.project;
  const here = where === NEW ? NEW : project?.id;
  const wish = useWish(key);
  // What was sent went to one project. Until its end is known there is no other one.
  const under = useBegunIn(key) ?? projects.find((one) => one.id === wish.open?.project)?.id;
  const goTo = (to: string) => go(promptAt(to, number), { replace: true });
  const elsewhere = under !== undefined && under !== here && (under === NEW || projects.some(({ id }) => id === under));
  useEffect(() => { if (elsewhere) goTo(under!); }, [elsewhere, under]);
  // Also if they were at another project, and began a new one in the menu.
  useEffect(() => arriveToWrite(WISH), [here === NEW]);
  // The way to a new task leads back here for as long as it is not sent.
  const [, keepIn] = useDraft<string>(WISH_IN);
  const writes = number === undefined && wish.text !== "";
  useEffect(() => { if (number === undefined) keepIn(writes ? here : undefined); }, [number, writes, here, keepIn]);
  const pick = (to: string) => { goTo(to); focusOn(to === NEW ? WISH : PROJECT); };
  return (
    <>
      <ToTheLead where={where} label="What should be done?" without="Write what you want first." written={wish.to(project?.id ?? "")} take={pick}
        next={(project) => go(href(["projects", project], { panel: leadPanel(project) }))}
        draft={has && { number: number!, title: title!, gone: has.gone, take: () => { moveWords(host, key, NEW_TASK); go(promptAt(project?.id ?? NEW), { replace: true }); focusOn(WISH); } }}
        tools={<ProjectChoice id={PROJECT} projects={projects} value={where === NEW ? NEW : project} disabled={under !== undefined} onChange={pick} onNew={() => pick(NEW)} className="min-h-8.5 px-2 text-sm font-semibold touch:min-h-touch" />} />
      {has && <AboutDraft draft={has.draft} gone={has.gone} project={projects.find(({ id }) => id === has.draft.projectId)} thrown={() => moveWords(host, key, NEW_TASK)} />}
    </>
  );
}

/** The field of the Lead's panel on a page of work. What one writes in one is there in the other. */
export function LeadField({ project, label }: { project: Project; label: string }) {
  const written = useWritten(`lead ${project.id}`);
  return <ToTheLead where={{ project }} label={label} without="Write your message first." written={written} quiet={!written.text} next={() => openPanel(leadPanel(project.id))} back={(about) => openPanel(leadPanel(project.id, about))} />;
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
