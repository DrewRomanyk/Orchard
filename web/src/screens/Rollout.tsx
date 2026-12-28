import type { Account, Project, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { flagsOf, phasesOf } from "../ui/phases.ts";
import type { Opens } from "./Artifacts.tsx";
import { isOver, LetMoves, MovedFlag } from "./MovedFlag.tsx";
import { OutsideCard } from "./OutsideCard.tsx";
import { Part } from "./Part.tsx";

export const ROLLOUT = "rollout";

/** The flags of a task. Orchard says how one stands that it moves itself, and its kind says it of any other. */
export function Rollout({ task, project, accounts, artifacts }: { task: Task; project: Project | undefined; accounts: Account[] | undefined; artifacts: Opens }) {
  const { plan: { flag }, rollouts, rolloutPlans, design } = task;
  const flags = flagsOf(task).filter(({ artifact }) => !rollouts.some((one) => one.artifactId === artifact.id && !isOver(one)));
  const plans = rolloutPlans?.plans ?? [];
  const waits = !design.publication || design.edit !== undefined;
  return (
    <Part id={ROLLOUT} title="Rollout">
      {rollouts.map((one) => <MovedFlag key={one.id} task={task} of={one} accounts={accounts} {...artifacts} />)}
      {plans.length > 0 && task.stage !== "dropped" && (waits
        ? <p className="text-muted-foreground">The design says how {plans.length === 1 ? <>the flag <Inert text={plans[0]!.flag} /> opens</> : `${plans.length} flags open`}. You decide about that when you approve it.</p>
        : <LetMoves task={task} plans={plans} accounts={accounts} />)}
      {flags.length === 0 && rollouts.length === 0 && plans.length === 0 && flag !== undefined && (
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
