import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

const END = "bar-end";

/** Where the page puts what belongs to it into the bar on top. */
export const BarEndPlace = () => <div id={END} className="ml-auto flex shrink-0 items-center gap-1 pl-2 empty:hidden" />;

const never = () => () => {};
/** The place is there once the frame is drawn, which can be right after the page. */
function usePlaceOf(id: string): Element | null {
  const [now, watch] = [() => document.getElementById(id), (told: () => void) => {
    if (document.getElementById(id)) return never();
    const look = new MutationObserver(() => { if (document.getElementById(id)) { look.disconnect(); told(); } });
    look.observe(document.body, { childList: true, subtree: true });
    return () => look.disconnect();
  }];
  return useSyncExternalStore(watch, now, () => null);
}

export function BarEnd({ children }: { children: ReactNode }) {
  const place = usePlaceOf(END);
  return place && createPortal(children, place);
}
