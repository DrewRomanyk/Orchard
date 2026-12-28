import { useId, useRef, type ReactNode } from "react";
import { Changed, Place } from "./parts.tsx";
import type { Shown } from "./shown.ts";
import { useStatus, type Change } from "./use.ts";

/**
 * For a menu in which one tap on a row decides, as `Act` is for a button. `off` is why no row takes a tap now, and `says` stands
 * below the rows: what changed since the owner opened it, and what the Host said. `then` takes the focus once the owner read that.
 * The owner's own change is no news to them, so nothing is said of it while it is `over` and the menu goes.
 */
export function useDeciding(change: Change, shown: Shown<object>, then: string, over: boolean): { off: string | undefined; says: ReactNode } {
  const { online } = useStatus();
  const why = useId();
  const next = useRef<HTMLElement>(null);
  const { facts, changed } = shown;
  const off = !online ? "Off until Orchard answers again."
    : change.busy || over ? "Sending…"
    : changed.length ? "Off until you have read what changed."
    : !facts ? "Off until everything has loaded."
    : undefined;
  return {
    off,
    says: (
      <>
        <Place id={change.place} />
        {changed.length > 0 && !change.busy && !over && <div ref={() => { next.current = document.getElementById(then); }}><Changed shown={shown} then={next} about={then} why={why} /></div>}
        {off !== undefined && <p id={why} role="status" className="text-muted-foreground">{off}</p>}
      </>
    ),
  };
}
