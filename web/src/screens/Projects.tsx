import * as paths from "../api/paths.ts";
import { buttonVariants } from "../components/button.tsx";
import { Inert } from "../text/Text.tsx";
import { Title, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { count } from "../ui/words.ts";
import { cn } from "cn";
import { ArchivedProjects } from "./Archived.tsx";
import { COVERS } from "./InShort.tsx";
import { Page } from "./WorkView.tsx";

export function ProjectsPage() {
  return (
    <Page>
      <div className="flex w-full max-w-216 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Title name="Projects" className="text-2xl font-semibold tracking-normal">Projects</Title>
          <a className={cn(buttonVariants({ variant: "outline", size: "sm" }), "touch:min-h-touch")} href={href(["projects", "new"])}>New project</a>
        </div>
        <Wait of={useRead(paths.read.projects)} what="projects">
          {(projects) => projects.length === 0 ? (
            <p>A project is a git repository on this computer. Add one to write its first task.</p>
          ) : (
            <ul className="grid list-none grid-cols-[minmax(0,1fr)] divide-y divide-border border-y border-border">
              {projects.map((p) => (
                <li key={p.id} className="relative flex min-h-13.5 flex-wrap items-center justify-between gap-x-4 px-1.5 py-2 hover:bg-hover">
                  <div className="min-w-0">
                    <a className={COVERS} href={href(["projects", p.id])}><Inert text={p.name} /></a>
                    <p className="text-sm wrap-anywhere text-muted-foreground"><Inert text={p.repo} /></p>
                  </div>
                  <p className="text-sm text-muted-foreground">{count(p.openTasks, "open task")}{p.paused && <>. Paused since <When at={p.paused.at} /></>}</p>
                </li>
              ))}
            </ul>
          )}
        </Wait>
        <ArchivedProjects />
      </div>
    </Page>
  );
}
