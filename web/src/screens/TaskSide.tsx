import type { ReactNode } from "react";
import type { Phase, Project } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Quote, When } from "../ui/parts.tsx";
import { short } from "../ui/words.ts";

/**
 * What one looks up about the task now and then: at the right on a wide screen, and below everything else
 * on a small one. Each part stands for itself, so that what the task waits for can come before these.
 */
export function TaskSide({ phase, project }: { phase: Phase; project: Project | undefined }) {
  const { branch, baseCommit, baseMoved, save } = phase;
  if (!branch) return null;
  return (
    <section aria-label={`Where ${phase.name} is kept`} className="grid grid-cols-[minmax(0,1fr)] gap-4 font-sans text-base">
      <Part title="Branch">
        <p><code><Inert text={branch} /></code></p>
        {baseCommit && (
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
