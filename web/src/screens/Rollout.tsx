import type { Project, Task, TaskArtifact } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { ChevronRight, Switch } from "../components/icons.tsx";
import { Sign } from "../frame/Glyph.tsx";
import { Inert } from "../text/Text.tsx";
import { firstFields } from "../ui/kinds.ts";
import { flagsOf, phasesOf } from "../ui/phases.ts";
import { FieldValue } from "./Artifact.tsx";
import type { Opens } from "./Artifacts.tsx";
import { Part } from "./Part.tsx";
import { StepBar } from "./StepBar.tsx";

export const ROLLOUT = "rollout";

/** The flags of a task, each as its own kind reports it. */
export function Rollout({ task, project, artifacts }: { task: Task; project: Project | undefined; artifacts: Opens }) {
  const flags = flagsOf(task);
  const { flag } = task.plan;
  return (
    <Part id={ROLLOUT} title="Rollout">
      {flags.length === 0 && flag !== undefined && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <p>It ships behind the flag <code><Inert text={flag} /></code>. Nobody linked that flag to this task, so Orchard only knows what somebody said about it.</p>
          <ul className="grid list-none gap-1 text-muted-foreground">
            {phasesOf(task, project).find(({ key }) => key === "rollout")?.steps.map(({ key, word, is }) => <li key={key}>{word}: {is === "past" ? "yes" : "not yet, as far as anybody said"}</li>)}
          </ul>
        </div>
      )}
      {flags.map((one) => <Flag key={one.linkId} of={one} {...artifacts} />)}
    </Part>
  );
}

function Flag({ of: { artifact, held }, open }: { of: TaskArtifact } & Opens) {
  const { id, title, state, asks, why } = artifact;
  const shown = firstFields(artifact.fields).filter(({ name }) => !artifact.steps.some(({ shows }) => shows === name));
  return (
    <section aria-labelledby={`flag-${id}`} className="grid grid-cols-[minmax(0,1fr)] gap-2.5 rounded-lg border border-border px-4 py-2.5">
      <div className="flex min-h-8 items-center gap-2.5">
        <Switch className="size-4 shrink-0" />
        <h3 id={`flag-${id}`} className="min-w-0 flex-1 truncate font-semibold"><Inert text={title} /></h3>
        {asks + held.length > 0 && <span className="shrink-0 text-sm"><Sign state="action">Needs you</Sign></span>}
        <Button variant="ghost" size="icon" aria-label={`All about the flag ${title}`} onClick={() => open(id)}><ChevronRight /></Button>
      </div>
      {state === "gone" ? <p className="text-muted-foreground">It is gone.</p> : state === "new" ? <p className="text-muted-foreground">Not read yet.</p> : (
        <>
          {state === "unknown" && <p className="text-muted-foreground">Cannot be read now. This is how it was last.{why && <> <Inert text={why} /></>}</p>}
          <StepBar of={artifact} />
          {shown.length > 0 && <p className="flex flex-wrap gap-x-4 text-sm text-muted-foreground">{shown.map((field) => <span key={field.name} className="inline-flex gap-1"><Inert text={field.title} />: <span className="text-foreground"><FieldValue field={field} /></span></span>)}</p>}
        </>
      )}
    </section>
  );
}
