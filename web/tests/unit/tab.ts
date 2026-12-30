import { afterEach } from "node:test";

interface Tab {
  postMessage: (data: unknown) => void;
  onmessage: ((event: MessageEvent) => void) | null;
}

const tabs: Tab[] = [];

/** Another tab, as the page's connection sees it. It ends every session after a test, so that nothing keeps running. */
export function tab(): Tab {
  const made: Tab = { postMessage: () => {}, onmessage: null };
  tabs.push(made);
  return made;
}

/** What another tab says when the owner signed out there. */
export const ended = (left = "token", demo = false, began = 1): MessageEvent => ({ data: { left, began, demo } }) as MessageEvent;

/** All that a page has in a test, also none. One that is left out keeps its page, and so the whole run, alive for ever. */
const KEYS = [undefined, "token", "another", "newer", "own"];

afterEach(() => {
  for (const { onmessage } of tabs.splice(0)) for (const left of KEYS) onmessage?.({ data: { ...ended().data as object, left } } as MessageEvent);
});
