/** A message of any talk. Numbers only go up. */
interface One { n: number }

export const MOST = 100;

export function atBeginning(page: One[]) {
  return page.length < MOST;
}

export function overlaps<T extends One>(previous: T[], incoming: T[]) {
  const known = new Set(previous.map(message => message.n));
  return incoming.some(message => known.has(message.n));
}

export function joinMessages<T extends One>(previous: T[], incoming: T[]) {
  return overlaps(previous, incoming) ? prepend(previous, incoming) : incoming;
}

export function prepend<T extends One>(previous: T[], incoming: T[]) {
  const byNumber = new Map(previous.map((message) => [message.n, message]));
  for (const message of incoming) byNumber.set(message.n, message);
  return [...byNumber.values()].sort((a, b) => a.n - b.n);
}
