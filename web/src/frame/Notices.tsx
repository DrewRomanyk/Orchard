import { useEffect, useState } from "react";
import { read } from "../api/paths.ts";
import { answersIn, needsOf } from "../ui/notices.ts";
import { useSettings } from "../ui/settings.ts";
import { isSeen, permission, tellEnd, Teller, usePermission } from "../ui/teller.ts";
import { useHost, useRead, useStatus } from "../ui/use.ts";
import type { Work } from "./Sidebar.tsx";

/** Tells the owner what newly needs them while they look at something else, if they want that. */
export function Notices({ inbox, projects }: Pick<Work, "inbox" | "projects">) {
  const { notify } = useSettings();
  const allowed = usePermission() === "granted";
  const [teller, tells] = useTeller();
  const initiatives = useRead(read.initiatives);
  // Those that come later would seem new. If the Host refuses them, everything else is still told.
  const asked = initiatives.value ?? (initiatives.refusal && []);
  const threads = useRead(read.threads);
  const talks = threads.value ?? (threads.refusal && []);
  useEffect(() => {
    if (teller && inbox && asked && talks) void teller.hear([...needsOf(inbox, asked, projects ?? []), ...answersIn(talks)], allowed ? notify : undefined, tells);
  }, [teller, tells, inbox, initiatives, threads, projects, notify, allowed]);
  const { online } = useStatus();
  const away = useAway(online);
  useEffect(() => {
    // Before the page has reached Orchard for the first time it does not know which of the two it is.
    if (teller && (online || away)) void teller.reach(away, allowed ? notify : undefined, tells);
  }, [teller, tells, online, away, notify, allowed]);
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

/** How long Orchard may be away before the owner hears of it, longer than a restart. */
const AWAY = 180_000;
const LOOK = 15_000;
/** A page in the background gets its turn once a minute. After a longer gap the computer slept. */
const SLEPT = 90_000;

/**
 * Whether the page still failed to reach Orchard so long after it lost it. The clock alone does not say that: it also
 * goes on while the computer sleeps, and nobody tries then. So the wait starts anew after sleeping.
 */
function useAway(online: boolean): boolean {
  const host = useHost();
  const [away, setAway] = useState(false);
  useEffect(() => {
    setAway(false);
    if (online) return undefined;
    let since = Date.now();
    let last = since;
    const timer = setInterval(() => {
      const now = Date.now();
      if (now < last || now - last > SLEPT) since = now;
      last = now;
      if (Number(host.status().failedAt ?? 0) - since >= AWAY) setAway(true);
    }, LOOK);
    return () => clearInterval(timer);
  }, [host, online]);
  return away && !online;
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
