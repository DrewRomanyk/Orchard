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

export function joinMessages<T extends One>(previous: T[], incoming: T[]) {
  return overlaps(previous, incoming) ? prepend(previous, incoming) : incoming;
}

export function prepend<T extends One>(previous: T[], incoming: T[]) {
  const byNumber = new Map(previous.map((message) => [message.n, message]));
  for (const message of incoming) byNumber.set(message.n, message);
  return [...byNumber.values()].sort((a, b) => a.n - b.n);
}
