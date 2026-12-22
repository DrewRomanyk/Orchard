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

afterEach(() => {
  for (const { onmessage } of tabs.splice(0)) onmessage?.({ data: "ended" } as MessageEvent);
});
