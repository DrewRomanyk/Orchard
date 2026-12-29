import type { CheckCommand, Phase, WorkflowPhase } from "../api/types.ts";
import { Tick } from "../components/choice.tsx";

/** Whether the line is ticked before the owner touches it. This is the only place that says so. */
export const CHECKS_ACCEPT = true;

/** An optional step that is still off does not say what it is, so it counts as one that the checks can accept. The Host decides. */
type Step = Pick<Phase | WorkflowPhase, "name" | "review" | "designs">;

/** Whether the checks can accept any of these steps, which are all that start by themselves, in order. Never a review, a design or the last one. */
export const canAccept = (steps: Step[], checks: CheckCommand[] | undefined): boolean =>
  checks !== undefined && checks.length > 0 && steps.slice(0, -1).some(({ review, designs }) => !review && !designs);

/**
 * What a yes that lets the checks of the pull request count says. Only a tap beside these words sends it. A pull request
 * begins as a draft, and many projects run their large checks only once it is none any more.
 */
export const RequestChecks = () => (
  <p className="text-sm text-muted-foreground">Once the work stands in a pull request, that one’s own checks count too. If a check of the pull request does not run on a draft, the project’s own checks decide, and Orchard names it.</p>
);

/** It stands beside the tap that gives it. Without a step that this is about, nothing is asked. */
export function ChecksAccept({ on, set, can, busy = false }: { on: boolean; set: (on: boolean) => void; can: boolean; busy?: boolean }) {
  if (!can) return null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)]">
      <Tick checked={on} disabled={busy} onTick={set}>Accept a step by itself if every check passes</Tick>
      <p className="text-sm text-muted-foreground">{on
        ? "The next step then starts without you. You still accept every review and the last step, and any step that names a gap, changes what a check runs or gives another reason for doubt. Where you set who accepts a step, that counts."
        : "You accept each step before the next one starts."}</p>
    </div>
  );
}
