import type { Project, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { flagsOf, phasesOf } from "../ui/phases.ts";
import type { Opens } from "./Artifacts.tsx";
import { OutsideCard } from "./OutsideCard.tsx";
import { Part } from "./Part.tsx";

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
            {phasesOf(task, project).find(({ part }) => part === "rollout")?.steps.map(({ key, word, is }) => <li key={key}>{word}: {is === "past" ? "yes" : "not yet, as far as anybody said"}</li>)}
          </ul>
        </div>
      )}
      {flags.map((one) => <OutsideCard key={one.linkId} of={one} {...artifacts} />)}
    </Part>
  );
}
