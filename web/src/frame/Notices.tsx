import { useEffect, useState } from "react";
import type { InboxItem } from "../api/types.ts";
import { useSettings } from "../ui/settings.ts";
import { isSeen, Teller, usePermission } from "../ui/teller.ts";

/** Tells the owner what newly needs them while they look at something else, if they want that. */
export function Notices({ items }: { items: InboxItem[] | undefined }) {
  const { notify } = useSettings();
  const allowed = usePermission() === "granted";
  const [teller, tells] = useTeller();
  useEffect(() => {
    if (teller && items) void teller.hear(items, allowed ? notify : undefined, tells);
  }, [teller, tells, items, notify, allowed]);
  return null;
}

/** One for as long as somebody is signed in, and whether it is this window that tells. */
function useTeller(): [Teller | undefined, boolean] {
  const [teller, setTeller] = useState<Teller>();
  const [tells, setTells] = useState(false);
  useEffect(() => {
    const stop = new AbortController();
    const { signal } = stop;
    void navigator.serviceWorker?.ready.then((registration) => {
      if (signal.aborted) return;
      const next = new Teller(registration, () => isSeen(registration));
      setTeller(next);
      // Of several windows the one with the lock tells. When it goes, the browser gives the lock to the next.
      navigator.locks.request("orchard.notices", { signal }, () => new Promise<void>((done) => {
        setTells(true);
        signal.addEventListener("abort", () => void next.hear([], undefined, true).then(done));
      })).catch(() => undefined);
    });
    return () => stop.abort();
  }, []);
  return [teller, tells];
}
