import type { Fate } from "../api/types.ts";

/** A message of any talk. Numbers only go up. */
interface One { n: number; fate?: Fate }

export const MOST = 100;

export function atBeginning(page: One[]) {
  return page.length < MOST;
}

export function overlaps<T extends One>(previous: T[], incoming: T[]) {
  const known = new Set(previous.map(message => message.n));
  return incoming.some(message => known.has(message.n));
}

/**
 * The newest ones reach back to all that wait. One that waited and is gone from them can have been taken back, and its words with
 * it. So the older ones are read anew.
 */
export function leftWaiting<T extends One>(newest: T[], now: T[]) {
  const here = new Set(now.map(message => message.n));
  return newest.some(({ n, fate }) => fate?.state === "waits" && !here.has(n));
}

/** What the page has, as of the newest ones that it has seen. */
export interface History<T> { kept: T[]; begins: boolean; newest: T[] }

export const historyOf = <T extends One>(newest: T[]): History<T> => ({ kept: newest, begins: atBeginning(newest), newest });

/** With the newest ones of now. Drawn in one step: an old one that stood there for a moment first would leave a gap as high as many rows. */
export function withNewest<T extends One>(had: History<T>, now: T[]): History<T> {
  if (had.newest === now) return had;
  return leftWaiting(had.newest, now) || !overlaps(had.kept, now) ? historyOf(now) : { ...had, kept: prepend(had.kept, now), newest: now };
}

export function prepend<T extends One>(previous: T[], incoming: T[]) {
  const byNumber = new Map(previous.map((message) => [message.n, message]));
  for (const message of incoming) byNumber.set(message.n, message);
  return [...byNumber.values()].sort((a, b) => a.n - b.n);
}
