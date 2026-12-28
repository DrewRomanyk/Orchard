import { useEffect, useId, useRef } from "react";
import type { Account, Cannot } from "../api/types.ts";
import { Segmented } from "../components/segmented.tsx";
import { Inert } from "../text/Text.tsx";
import { useDraft } from "../ui/use.ts";

// What happens with the owner's words while an agent works. One choice for a thread, the Lead and the agent of a task.

type Way = "queue" | keyof Cannot;

const NAMES: Record<Way, string> = { queue: "Queue", steer: "Steer", interrupt: "Interrupt" };
const DOES: Record<Way, string> = {
  queue: "It gets this when it has finished what it does now. If it ends before that, this waits for the next one and does not start it.",
  steer: "It reads this at its next step and goes on with its work.",
  interrupt: "It stops what it does now and goes on with these words, in the same thread.",
};

/** A way that is not the usual one, and the run that it was chosen for. */
interface Chosen { way: Exclude<Way, "queue">; of: string }

/** Where the choice for the words at `key` is. */
export const wayOf = (key: string) => `${key} way`;

/** The choice for the words at `key`. Without one they are queued. */
export function useChosen(key: string): [Chosen | undefined, (chosen: Chosen | undefined) => void] {
  const [kept, set] = useDraft<Chosen | Chosen["way"]>(wayOf(key));
  // Earlier versions kept only the way in the browser. Nobody knows for which run that was, so the owner is asked.
  return [typeof kept === "string" ? { way: kept, of: "" } : kept, set];
}

/**
 * The choice, and why nothing can go out that way. Whatever cannot be done stays chosen for as long as the words at `key`,
 * so Orchard never does another one in its place, also not after the agent ended. It is about the `run` that was at work
 * then, and nobody chose it for the next one, or for one in another project. A `draft` can go out without words.
 */
export function useWays(key: string, account: Account | undefined, atWork: boolean, run: string, text: boolean, draft = false) {
  const [chosen, set] = useChosen(key);
  const way = chosen?.way ?? "queue";
  const words = text || draft;
  const choose = (way: Way) => set(way === "queue" ? undefined : { way, of: run });
  const over = chosen !== undefined && (!atWork || chosen.of !== run);
  useEffect(() => { if (over && !words) set(undefined); }, [over, words, set]);
  // A field can go away, also with its agent. A choice without words of the owner's is about nothing then.
  const has = useRef(text);
  useEffect(() => { has.current = text; }, [text]);
  useEffect(() => () => { if (!has.current) set(undefined); }, [set]);
  if (over && words && atWork) {
    return { off: "Say first what happens with your words.", interrupts: false, clear: () => set(undefined), ways: (
      <p role="status" className="px-2 text-sm">You chose {NAMES[way]} for another run. <button type="button" className="link" onClick={() => choose(way)}>{NAMES[way]} this one</button> or <button type="button" className="link" onClick={() => choose("queue")}>let it wait</button></p>
    ) };
  }
  if (over && words) {
    return { off: "Say first that this may start an agent.", interrupts: false, clear: () => set(undefined), ways: (
      <p role="status" className="px-2 text-sm">You chose {NAMES[way]}, and no agent is at work here now. <button type="button" className="link" onClick={() => choose("queue")}>Send it as a new message</button></p>
    ) };
  }
  const off = way === "queue" ? undefined : account ? account.cannot[way] : "Off until it is known what this agent can do.";
  // Each message says its own way, so nobody ends a run with a word that only came later.
  return { off, interrupts: atWork && way === "interrupt", clear: () => set(undefined), ways: atWork && <Ways way={way} choose={choose} off={off} /> };
}

/** Where these words can only wait, such as in a window beside the conversation. Whoever chose another way for them there says first that they may. */
export function useOnlyWaits(key: string) {
  const [chosen, set] = useChosen(key);
  if (!chosen) return {};
  return { off: "Say first that these words may wait.", ways: (
    <p role="status" className="text-sm">You chose {NAMES[chosen.way]} for these words. Here they can only wait for the worker. <button type="button" className="link" onClick={() => set(undefined)}>Let them wait</button></p>
  ) };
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
