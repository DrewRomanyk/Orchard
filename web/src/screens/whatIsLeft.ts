import type { Account, LeftOf, WhatIsLeft } from "../api/types.ts";
import { count } from "../ui/words.ts";

/** From then on a number no longer reads as if it were new. */
const OLD = 10 * 60_000;

/** From here on, a share in percent is worth a word before a start. */
export const LITTLE = 20;

/** A limit that started again since it was read. What was left of it says nothing any more. */
const isGone = ({ resets }: LeftOf, readAt: number, now: number) => {
  const at = resets === undefined ? NaN : Date.parse(resets);
  return at > readAt && at <= now;
};

/** A script has no limits. */
export const hasLimits = ({ kind }: Account) => kind !== "stand_in";

/** The limits whose number still counts. */
export function stillLeft({ limits, readAt }: WhatIsLeft, now: number): LeftOf[] {
  return limits.filter((one) => !isGone(one, Date.parse(readAt ?? ""), now));
}

/** The Host asks a tool at most once a minute, and gives the last answer until then. */
const AGAIN = 61_000;

/**
 * When a page has to look once more, because a limit starts again after this reading. It does not matter how long ago
 * that was: a page can sleep through it.
 */
export function looksAgain({ limits, readAt }: WhatIsLeft): number | undefined {
  const read = Date.parse(readAt ?? "");
  const after = limits.map(({ resets }) => Date.parse(resets ?? "")).filter((at) => at > read);
  return after.length ? Math.max(Math.min(...after) + 1000, read + AGAIN) : undefined;
}

/**
 * For each group of models the limit with the smallest share left. Of two with the same share it is the one that takes
 * longer to start again. The tool does not say which group a model belongs to, so none is left out.
 */
export function lowest(limits: LeftOf[]): LeftOf[] {
  const of = new Map<string | undefined, LeftOf>();
  const later = (one: LeftOf) => (one.resets === undefined ? 0 : Date.parse(one.resets));
  for (const one of limits) {
    const was = of.get(one.of);
    if (!was || one.left < was.left || (one.left === was.left && later(one) > later(was))) of.set(one.of, one);
  }
  return [...of.values()];
}

/** How old a reading is, and whether that has to be said plainly. */
export function age(readAt: string, now: number): { ago: string; old: boolean } {
  const minutes = Math.max(0, Math.floor((now - Date.parse(readAt)) / 60_000));
  const ago = minutes === 0 ? "just now" : minutes < 60 ? `${count(minutes, "minute")} ago` : `${count(Math.floor(minutes / 60), "hour")} ago`;
  return { ago, old: now - Date.parse(readAt) >= OLD };
}
