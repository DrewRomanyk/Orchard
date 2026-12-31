import type { ActsThen as WillAct } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { actsMore, actsThen } from "../ui/words.ts";

/** What can happen without another tap as soon as rules of the owner count for it. The tap beside it is a yes to that. */
export function ActsThen({ of }: { of: WillAct[] }) {
  if (!of.length) return null;
  return <p><b className="font-semibold"><Inert text={actsThen(of)} /></b></p>;
}

export const actsChanged = (was: WillAct[], now: WillAct[]) => (actsMore(was, now) ? "what your rules do by themselves" : undefined);
export const leadChanged = (was: WillAct[], now: WillAct[]) => (actsMore(was, now) ? "what the Lead may do" : undefined);
export const workerChanged = (was: WillAct[], now: WillAct[]) => (actsMore(was, now) ? "what a worker may do" : undefined);
