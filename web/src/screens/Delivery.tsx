import * as paths from "../api/paths.ts";
import type { Id, Phase, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Quote } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";

/** Whether the owner's repository has the accepted branch. Only a delivered one is said to be there. */
export function Delivery({ phase }: { phase: Phase }) {
  const branch = <code><Inert text={phase.branch ?? "for this phase"} /></code>;
  const { state } = phase.delivery!;
  if (state === "delivered") return <p className="quiet">Your repository has it as the branch {branch}. Merging is up to you.</p>;
  if (state === "waiting") return <p className="quiet">Orchard is adding the branch {branch} to your repository.</p>;
  return (
    <div className="note bad">
      <p><b>Your repository does not have the branch {branch} yet.</b></p>
      <NotDelivered phase={phase} />
    </div>
  );
}

/** The reason and a way on, for the phase and for the Inbox. */
export function NotDelivered({ phase }: { phase: Phase }) {
  return (
    <>
      <p>Orchard could not add it: <Quote text={phase.delivery?.why ?? ""} /></p>
      <p className="quiet">The accepted work is safe in Orchard’s own copy, and the worker did nothing wrong. Orchard also tries again by itself every minute.</p>
      {phase.result && <TryAgain phase={phase} result={phase.result.id} />}
    </>
  );
}

function TryAgain({ phase, result }: { phase: Phase; result: Id }) {
  const change = useChange(`phase ${phase.id}`);
  const shown = useShown({ result, why: phase.delivery?.why }, { result: "the accepted result", why: "the reason" });
  return (
    <Act change={change} shown={shown} onAct={(was) =>
      void change.send<Task, { requestId: string; resultId: Id }>(paths.phase(phase.id) + "/branch", { resultId: was.result }, {
        say: "Orchard tried again", shows: paths.read.task(phase.taskId),
      })}>Try again</Act>
  );
}
