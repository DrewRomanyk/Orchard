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
export const ended = (session = "token", demo = false): MessageEvent => ({ data: { now: "ended", session, demo } }) as MessageEvent;

afterEach(() => {
  for (const { onmessage } of tabs.splice(0)) for (const key of ["token", "another", "newer"]) for (const demo of [false, true]) onmessage?.(ended(key, demo));
});
