import type { Cannot, ChangeWords, Fate, InterruptWith, Refusal, Run } from "../src/api/types.ts";

// What becomes of the owner's words to an agent, by the rules and in the words of `own_words.rs`.

interface Told { text: string; fate?: Fate; state?: string }

export const CANNOT: Cannot = {
  steer: "The way Orchard runs this tool today, it takes no words while it works.",
};
export const CANNOT_GO_ON: Cannot = { ...CANNOT, interrupt: "Orchard cannot let this tool go on in the same thread yet. You can stop the agent and then write." };

/** Why nobody can steer this agent, as in `steering.rs`. */
export const isDeaf = ({ steer }: Cannot, run: Run | undefined): string | undefined => steer ?? (run?.hears ? run.hears.whyNot : "Orchard does not look after this agent any more. It is about to end.");
/** Orchard told it that words wait. */
export const isTold = (run: Run): void => { run.hears = { toldAt: new Date().toISOString() }; };

/** What becomes of a run that the owner interrupted, as in `interrupts.rs`. */
export const interrupts = (run: Run): void => {
  Object.assign(run, { endedAt: new Date().toISOString(), ending: "stopped", detail: "You interrupted it.", interrupted: { goesOn: true } });
  delete run.lastSign;
  delete run.hears;
};
/** True if it was only still about to go on. */
export const goesNotOn = (run: Run | undefined, why: string): boolean => {
  if (!run?.interrupted?.goesOn) return false;
  run.interrupted = { goesOn: false, why };
  delete run.setAside?.goesAlong;
  return true;
};
export const SAME = "The same agent goes on.";

/** A thread `begins` with its first message, which can be changed and not taken back. */
export const waits = (begins = false): Fate => ({ state: "waits", mayChange: true, mayTakeBack: !begins });
const given = (state: Fate["state"], at: string | undefined): Fate => ({ state, mayChange: false, mayTakeBack: false, ...(at !== undefined && { at }) });

export const gets = (one: Told): void => { one.fate = given("got", new Date().toISOString()); };
export const reads = (one: Told): void => { one.fate = given("read", one.fate?.at); };
export const leaves = (one: Told): void => { one.fate = given("unsure", one.fate?.at); };

/** Another wording for this one, or none. */
export function reword(one: Told | undefined, { was, text }: ChangeWords): [Refusal["error"], string] | undefined {
  if (!one?.fate) return ["not_found", "Orchard has no such thing any more, or it does not belong here."];
  const { state, mayTakeBack } = one.fate;
  if (state !== "waits" && state !== "taken_back") return ["outdated", "An agent got this message or can have got it, so it stays as it is. Write another one."];
  if (state === "taken_back" || one.text !== was) return ["outdated", "This has changed since the page showed it."];
  if (text?.trim() === "") return ["invalid", "The message is empty."];
  if (text === undefined && !mayTakeBack) return ["invalid", "The thread begins with this message, so it stays. You can change it."];
  Object.assign(one, text === undefined ? { text: "", fate: given("taken_back", undefined), ...(one.state && { state: "answered" }) } : { text: text.trim() });
  return undefined;
}

/** Whether this one, which waits, may end the run at work. */
export function mayInterruptWith(one: Told | undefined, run: Run | undefined, isAtWork: boolean, { was, generation }: InterruptWith): [Refusal["error"], string] | undefined {
  if (!one?.fate) return ["not_found", "Orchard has no such thing any more, or it does not belong here."];
  if (one.fate.state !== "waits" && one.fate.state !== "taken_back") return ["outdated", "An agent got this message or can have got it, so it stays as it is. Write another one."];
  if (one.fate.state === "taken_back" || !one.fate.mayChange || one.text !== was || !isAtWork || run?.generation !== generation) return ["outdated", "This has changed since the page showed it."];
  return undefined;
}
