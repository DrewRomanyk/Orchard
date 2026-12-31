import * as paths from "../api/paths.ts";
import type { Project } from "../api/types.ts";
import { cn } from "cn";
import { Button, buttonVariants } from "../components/button.tsx";
import { DropdownMenuItem, DropdownMenuLink } from "../components/dropdown-menu.tsx";
import { Archive, Gear, Pause, Plus, PullRequest } from "../components/icons.tsx";
import { BarEnd } from "../frame/Bar.tsx";
import { useLines } from "../frame/lines.ts";
import { useWork, type Work } from "../frame/Sidebar.tsx";
import { useLeadOpen } from "../frame/SidePanel.tsx";
import { leadIs } from "../frame/state.ts";
import { useWritten } from "../talk/Composer.tsx";
import { Inert } from "../text/Text.tsx";
import { toSettings } from "../ui/groups.ts";
import { Title, WaitPage } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { href, initiativeAt } from "../ui/route.ts";
import { focusOn, useRead } from "../ui/use.ts";
import { list } from "../ui/words.ts";
import { ArchiveArea, NoProject, useArchiving } from "./Archived.tsx";
import { AskLead, LeadButton, LeadField } from "./Ask.tsx";
import { useBegunIn, WISH } from "./ToLead.tsx";
import { PauseArea, usePausing } from "./Pause.tsx";
import { PriorityMenu } from "./Priority.tsx";
import { Page, WorkView } from "./WorkView.tsx";

// The work of a project, and nothing else. How it is set up is in its settings. See docs/proposals/calm-pages.md.

export function ProjectPage({ id }: { id: string }) {
  const work = useWork();
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(all) => {
        const project = all.find((p) => p.id === id);
        return project ? <Whole project={project} work={work} /> : <NoProject id={id} />;
      }}
    </WaitPage>
  );
}

function Whole({ project, work }: { project: Project; work: Work }) {
  const { id } = project;
  const pausing = usePausing(project);
  const archiving = useArchiving(project);
  const lines = useLines(work)?.filter((one) => one.project?.id === id);
  const { tasks, initiatives } = work;
  const empty = lines?.length === 0 && tasks !== undefined && initiatives.value !== undefined && ![...tasks, ...initiatives.value].some(({ projectId }) => projectId === id);
  return (
    <Page>
      <Title name={project.name} className="sr-only"><ProjectName of={project} /></Title>
      <BarEnd>
        <PriorityMenu of="project" id={id} priority={project.priority} last={<DropdownMenuItem onClick={archiving.archive}><Archive />Archive</DropdownMenuItem>}>
          {/* A phone has no room for the button. */}
          <DropdownMenuLink className="hidden max-sm:flex" href={toSettings(id)}><Gear />Settings</DropdownMenuLink>
          {!project.paused && <DropdownMenuItem onClick={pausing.pause}><Pause />Pause</DropdownMenuItem>}
          <DropdownMenuLink href={initiativeAt(id)}><Plus />New initiative</DropdownMenuLink>
          {/* Only at its place on GitHub can somebody have opened one. */}
          {project.upstream && <DropdownMenuLink href={href(["projects", id, "review"])}><PullRequest />Review a pull request</DropdownMenuLink>}
        </PriorityMenu>
        <a href={toSettings(id)} aria-label="Settings of this project" title="Settings of this project" className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "text-foreground max-sm:hidden")}><Gear /></a>
        <LeadButton project={id} is={leadIs(work, id)} />
      </BarEnd>
      <ArchiveArea project={project} back="more" {...archiving} />
      <PauseArea project={project} tasks={tasks} {...pausing} asked={pausing.asked && !archiving.step} />
      {empty ? <First project={project} /> : <><WorkView work={work} of={{ project: id }} /><AskLead project={project} /></>}
    </Page>
  );
}

/** An empty project has one question. */
function First({ project }: { project: Project }) {
  const { text, set, key, told } = useWritten(`lead ${project.id}`);
  const begun = useBegunIn(key);
  const open = useLeadOpen(project.id);
  const { unseenChecks } = project;
  return (
    <div className="mx-auto mt-[max(2rem,14dvh)] grid w-full max-w-(--col-reading) grid-cols-[minmax(0,1fr)] gap-5 pb-16">
      <h2 className="text-center text-[1.5rem] font-semibold tracking-normal">What should be done first?</h2>
      {open ? <p className="text-center text-muted-foreground">Write it to the Lead beside this page.</p> : (
        <>
          <LeadField project={project} label="Describe it" />
          {!text && !told && !begun && <p className="text-center text-muted-foreground">Or <Button variant="link" className="min-h-0 px-0 text-base no-underline hover:underline" onClick={() => { set("What would you do first in this project?"); focusOn(WISH); }}>ask the Lead what it would do first</Button></p>}
        </>
      )}
      {/* A check that cannot pass there otherwise shows only after a worker has finished. */}
      {unseenChecks && (
        <p className="text-center text-sm text-muted-foreground">
          Nobody has seen yet whether <Inert text={unseenChecks.length > 3 ? `${unseenChecks.length} checks` : list(unseenChecks)} /> can pass here. <a className="text-primary" href={toSettings(project.id, "work", "checks")}>Try {unseenChecks.length === 1 ? "it" : "them"} in the settings</a>
        </p>
      )}
    </div>
  );
}
