import type { LeadMessage } from "../api/types.ts";

export const MOST = 100;

export function atBeginning(page: LeadMessage[]) {
  return page.length < MOST;
}

export function overlaps(previous: LeadMessage[], incoming: LeadMessage[]) {
  const known = new Set(previous.map(message => message.n));
  return incoming.some(message => known.has(message.n));
}

export function joinMessages(previous: LeadMessage[], incoming: LeadMessage[]) {
  return overlaps(previous, incoming) ? prepend(previous, incoming) : incoming;
}

export function prepend(previous: LeadMessage[], incoming: LeadMessage[]) {
  const byNumber = new Map(previous.map((message) => [message.n, message]));
  for (const message of incoming) byNumber.set(message.n, message);
  return [...byNumber.values()].sort((a, b) => a.n - b.n);
}
