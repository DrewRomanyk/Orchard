import { Commit } from "../ui/comparison.tsx";
import * as paths from "../api/paths.ts";
import type { AddBranch, Phase, PhaseResult, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Quote } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";

const Name = ({ of }: { of: string }) => <code><Inert text={of} /></code>;

/** How the accepted commit got to the owner's repository. They may rename or delete the branch, so this is only what Orchard did. */
export function Delivery({ task, phase }: { task: Task; phase: Phase }) {
  const { state, branch } = phase.delivery!;
  if (state === "delivered") return <p className="text-muted-foreground">Orchard added it to your repository as the branch <Name of={branch} />. Merging is up to you.</p>;
  if (task.stage === "dropped") return <p className="text-muted-foreground">The accepted commit is not in your repository yet. Orchard goes on with that once you take the task up again.</p>;
  if (state === "waiting") return <p className="text-muted-foreground">Orchard is adding the branch <Name of={branch} /> to your repository.</p>;
  return <div className="note bad"><NotDelivered task={task} phase={phase} /></div>;
}

/** The reason and every way on, for the phase and for the page of what needs the owner. The name may exist, so only the commit is missing. */
export function NotDelivered({ task, phase }: { task: Task; phase: Phase }) {
  const { result, delivery } = phase;
  if (!result || !delivery) return null;
  return (
    <>
      <p><b>The accepted commit <Commit task={task} phase={phase} commit={result.commit} /> is not in your repository yet.</b> Orchard still has it, and the worker did nothing wrong.</p>
      <p>Orchard could not add it as <Name of={delivery.branch} />: <Quote text={delivery.why ?? ""} /></p>
      <TryAgain phase={phase} result={result} name={delivery.branch}>Try again</TryAgain>
      <p className="quiet">Orchard also tries again by itself every minute.</p>
      {delivery.otherName && (
        <>
          <p>If the name is the problem, you can also leave everything there as it is and add the commit as <Name of={delivery.otherName} />.</p>
          <TryAgain phase={phase} result={result} name={delivery.otherName}>Add it under this name</TryAgain>
        </>
      )}
    </>
  );
}

function TryAgain({ phase, result, name, children }: { phase: Phase; result: PhaseResult; name: string; children: string }) {
  const change = useChange(`phase ${phase.id}`);
  const shown = useShown({ result: result.id, name, why: phase.delivery?.why }, { result: "the accepted result", name: "the name of the branch", why: "the reason" });
  return (
    <Act change={change} shown={shown} onAct={(was) =>
      void change.send<Task, AddBranch>(paths.phase(phase.id) + "/branch", { resultId: was.result, branch: was.name }, {
        say: "Orchard tried to add the commit", shows: paths.read.task(phase.taskId),
      })}>{children}</Act>
  );
}
