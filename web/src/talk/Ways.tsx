import { useId, useState } from "react";
import type { Account, Cannot } from "../api/types.ts";
import { Segmented } from "../components/segmented.tsx";
import { Inert } from "../text/Text.tsx";

// What happens with the owner's words while an agent works. One choice for a thread, the Lead and the agent of a task.

type Way = "queue" | keyof Cannot;

const NAMES: Record<Way, string> = { queue: "Queue", steer: "Steer", interrupt: "Interrupt" };
const DOES: Record<Way, string> = {
  queue: "It gets this when it has finished what it does now. If it ends before that, this waits here and starts nothing.",
  steer: "It reads this at its next step and goes on with its work.",
  interrupt: "It stops what it does now and goes on with these words, in the same conversation.",
};

/** The choice, and why nothing can go out that way. Whatever cannot be done stays chosen, so Orchard never does another one in its place. */
export function useWays(account: Account | undefined) {
  const [way, choose] = useState<Way>("queue");
  const off = way === "queue" ? undefined : account ? account.cannot[way] : "Off until it is known what this agent can do.";
  return { off, ways: <Ways way={way} choose={choose} off={off} /> };
}

function Ways({ way, choose, off }: { way: Way; choose: (way: Way) => void; off: string | undefined }) {
  const id = useId();
  return (
    <div className="grid justify-items-start gap-1 px-1">
      <span id={id} className="sr-only">What happens with your words</span>
      <Segmented options={NAMES} value={way} onValueChange={choose} aria-labelledby={id} aria-describedby={`${id}-does`} />
      <p id={`${id}-does`} role="status" className="px-1 text-sm text-muted-foreground">{DOES[way]}{off !== undefined && <> <b className="text-foreground">Not possible now.</b> <Inert text={off} /></>}</p>
    </div>
  );
}
