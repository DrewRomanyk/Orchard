import type { ReactNode } from "react";
import type { Phase, Project, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Quote, When } from "../ui/parts.tsx";
import { short } from "../ui/words.ts";
import { OthersWait } from "./Waits.tsx";

/**
 * What one looks up about the task now and then: at the right on a wide screen, and below everything else
 * on a small one. Each part stands for itself, and what waits for the task comes first.
 */
export function TaskSide({ task, phase, project }: { task: Task; phase: Phase; project: Project | undefined }) {
  const kept = phase.branch !== undefined && <Kept phase={phase} branch={phase.branch} project={project} reviews={task.review !== undefined} />;
  return (kept || task.waitedForBy.length > 0) && (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 font-sans text-base">
      {task.waitedForBy.length > 0 && <Part title="Others wait for this"><OthersWait task={task} /></Part>}
      {kept}
    </div>
  );
}

function Kept({ phase, branch, project, reviews }: { phase: Phase; branch: string; reviews: boolean; project: Project | undefined }) {
  const { baseCommit, baseMoved, save } = phase;
  return (
    <section aria-label={`Where ${phase.name} is kept`} className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Part title="Branch">
        <p><code><Inert text={branch} /></code></p>
        {/* A review is about one commit for good, so nobody looks for a newer base. */}
        {baseCommit && !reviews && (
          <p className="text-sm text-muted-foreground">
            Started from <code>{short(baseCommit)}</code>{baseMoved
              ? <>. {project ? <code><Inert text={project.base} /></code> : "The base branch"} has newer commits since. This work does not include them.</>
              : ", still the newest"}
          </p>
        )}
      </Part>
      {save && (
        <Part title="Last save">
          <p><Quote text={save.note} /></p>
          <p className="text-sm text-muted-foreground"><code>{short(save.commit)}</code>, <When at={save.at} /></p>
        </Part>
      )}
    </section>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <h3 className="text-sm font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}
