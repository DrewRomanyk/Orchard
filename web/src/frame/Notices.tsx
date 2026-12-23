import { useEffect, useState } from "react";
import { read } from "../api/paths.ts";
import { needsOf } from "../ui/notices.ts";
import { useSettings } from "../ui/settings.ts";
import { isSeen, permission, tellEnd, Teller, usePermission } from "../ui/teller.ts";
import { useRead } from "../ui/use.ts";
import type { Work } from "./Sidebar.tsx";

/** Tells the owner what newly needs them while they look at something else, if they want that. */
export function Notices({ inbox, projects }: Pick<Work, "inbox" | "projects">) {
  const { notify } = useSettings();
  const allowed = usePermission() === "granted";
  const [teller, tells] = useTeller();
  const initiatives = useRead(read.initiatives);
  // Those that come later would seem new. If the Host refuses them, everything else is still told.
  const asked = initiatives.value ?? (initiatives.refusal && []);
  useEffect(() => {
    if (teller && inbox && asked) void teller.hear(needsOf(inbox.items, asked, projects ?? []), allowed ? notify : undefined, tells);
  }, [teller, tells, inbox, initiatives, projects, notify, allowed]);
  return null;
}

/** On the sign-in page, in place of the other one. */
export function Ended({ byItself }: { byItself: boolean }) {
  const { notify } = useSettings();
  useEffect(() => {
    const tells = byItself && notify !== undefined && permission() === "granted";
    void navigator.serviceWorker?.ready.then((registration) => tellEnd(registration, () => isSeen(registration), tells)).catch(() => undefined);
  }, []);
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
