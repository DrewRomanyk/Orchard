import type { Account, LeftOf, Pace, WhatIsLeft } from "../api/types.ts";
import { count } from "../ui/words.ts";

/** From then on a reading says its age, and a page asks for a newer one. */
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
 * When a page has to look once more, because the reading is old or a limit starts again after it. It does not matter how
 * long ago that was: a page can sleep through it, or open with an old one. Asking a tool for this asks no model.
 */
export function looksAgain({ limits, readAt }: WhatIsLeft): number | undefined {
  const read = Date.parse(readAt ?? "");
  if (Number.isNaN(read)) return undefined;
  const after = limits.map(({ resets }) => Date.parse(resets ?? "")).filter((at) => at > read);
  return Math.max(after.reduce((next, at) => Math.min(next, at + 1000), read + OLD), read + AGAIN);
}

/**
 * For each group of models the limit with the smallest share left. Of two with the same share it is the one that takes
 * longer to start again. The tool does not say which group a model belongs to, so none is left out.
 */
export function lowest(limits: LeftOf[]) {
  const of = new Map<string | undefined, LeftOf & { left: number }>();
  const later = (one: LeftOf) => (one.resets === undefined ? 0 : Date.parse(one.resets));
  for (const one of limits) {
    if (one.left === undefined) continue;
    const was = of.get(one.of);
    if (!was || one.left < was.left || (one.left === was.left && later(one) > later(was))) of.set(one.of, { ...one, left: one.left });
  }
  return [...of.values()];
}

/** Display only. Counts can be larger than a JS integer, and decimal subtraction must not
 * make 0.3 minus 0.1 look smaller than 0.2. The Host sends finite JSON numbers as text. */
function decimal(text: string) {
  const parts = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(text);
  if (!parts || text.length > 32) return undefined;
  const fraction = parts[2] ?? "";
  const places = fraction.length - Number(parts[3] ?? 0);
  // Bound the expanded amount before computing powers or printing hundreds of digits.
  if (places > 30 || parts[1]!.length + fraction.length - places > 30) return undefined;
  return { digits: BigInt(parts[1]! + fraction), places };
}

export function amountLeft({ used, total, unit }: LeftOf): { words: string; share?: number } {
  const units = unit === "%" ? "%" : ` ${unit ?? "Unknown"}`;
  const part = used !== undefined && decimal(used);
  const whole = total !== undefined && decimal(total);
  if (!part || !whole) {
    const what = part ? `${used}${units} used` : "Used Unknown";
    return { words: `${what} · Total ${whole ? total : "Unknown"}${part ? "" : ` · Unit ${unit ?? "Unknown"}`}` };
  }
  const places = Math.max(0, part.places, whole.places);
  const scaled = (one: typeof part) => one.digits * 10n ** BigInt(places - one.places);
  const out = scaled(part), all = scaled(whole);
  const rest = all > out ? all - out : 0n;
  const share = all ? Number(rest * 1000000n / all) / 10000 : undefined;
  if (unit === "%") return share === undefined ? { words: "Unknown" } : { words: `${share}% left`, share };
  const digits = String(rest).padStart(places + 1, "0");
  const left = places ? `${digits.slice(0, -places)}.${digits.slice(-places)}`.replace(/\.?0+$/, "") : digits;
  const words = `${left} of ${total}${units} left`;
  return share === undefined ? { words } : { words, share };
}

/** The pace says something about the moment of the reading. So an old one has none, and neither has one that is from later than now. */
export function paceNow({ pace }: LeftOf, readAt: string, now: number | undefined): Pace | undefined {
  const old = now === undefined ? NaN : now - Date.parse(readAt);
  // The two are not always from the same clock, but both say the second.
  return old > -1000 && old < OLD ? pace : undefined;
}

/** How old a reading is, once that is worth a word. */
export function age(readAt: string, now: number): string | undefined {
  const old = now - Date.parse(readAt);
  if (old < OLD) return undefined;
  const minutes = Math.floor(old / 60_000);
  return minutes < 60 ? `${count(minutes, "minute")} ago` : `${count(Math.floor(minutes / 60), "hour")} ago`;
}
