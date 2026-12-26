import * as paths from "../api/paths.ts";
import { Inert } from "../text/Text.tsx";
import { Title, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { count } from "../ui/words.ts";
import { ArchivedProjects } from "./Archived.tsx";

export function ProjectsPage() {
  return (
    <div className="page">
      <div className="top">
        <Title name="Projects">Projects</Title>
        <a className="btn plain" href={href(["projects", "new"])}>New project</a>
      </div>
      <Wait of={useRead(paths.read.projects)} what="projects">
        {(projects) => projects.length === 0 ? (
          <p>A project is a git repository on this computer. Add one to write its first task.</p>
        ) : (
          <ul className="plain rows">
            {projects.map((p) => (
              <li key={p.id} className="item">
                <a className="cover" href={href(["projects", p.id])}><Inert text={p.name} /></a>
                <p className="quiet"><Inert text={p.repo} /></p>
                <p className="quiet">{count(p.openTasks, "open task")}{p.paused && <>. Paused since <When at={p.paused.at} /></>}</p>
              </li>
            ))}
          </ul>
        )}
      </Wait>
      <ArchivedProjects />
    </div>
  );
}
