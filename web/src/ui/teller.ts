import { useSyncExternalStore } from "react";
import { noticeOf, type Need, type Notify } from "./notices.ts";
import { NEEDS_YOU } from "./route.ts";

/** What a notification of ours remembers. It outlives the page that showed it. */
interface Told {
  /** Missing on a test, and on those that say why nothing else comes. */
  things?: string[];
  to: string;
}

/** The part of the browser's registration that this needs. */
export type Board = Pick<ServiceWorkerRegistration, "getNotifications" | "showNotification">;

/** The tag of the one that says that the session ended. */
const ENDED = "ended";
/** The tag of the one that says that Orchard cannot be reached. */
const AWAY = "away";

/**
 * Shows a notification for what is new among the things that need the owner, and takes it away once its
 * thing is settled. What waits already when the page opens is not new: the owner has it before them.
 * So nothing has to be kept for the next time.
 */
export class Teller {
  #board: Board;
  /** Whether the owner looks at Orchard. Then the page itself shows what is new. */
  #seen: () => Promise<boolean>;
  #known: Set<string> | undefined;
  #away = false;
  #last: Promise<void> = Promise.resolve();

  constructor(board: Board, seen: () => Promise<boolean>) {
    this.#board = board;
    this.#seen = seen;
  }

  /**
   * What the Host says now. Only one window `tells`. The others listen, so that each can go on for it.
   * Without `notify` everything on show is taken away.
   */
  hear(needs: Need[], notify: Notify | undefined, tells: boolean): Promise<void> {
    const now = new Map(needs.map((need) => [need.thing, need]));
    const known = this.#known;
    const fresh = known ? [...now.keys()].filter((thing) => !known.has(thing)) : [];
    this.#known = new Set(now.keys());
    if (!tells) return this.#last;
    // One after the other, so that the next one finds what this one showed.
    return (this.#last = this.#last.then(() => this.#tell(now, fresh, notify)).catch(() => undefined));
  }

  /**
   * Whether Orchard has not answered for minutes. One notification then says so once, because silence would look as
   * if nothing waits. Say `false` only when Orchard answers again: that takes it away.
   */
  reach(away: boolean, notify: Notify | undefined, tells: boolean): Promise<void> {
    const fresh = away && !this.#away;
    this.#away = away;
    if (!tells) return this.#last;
    return (this.#last = this.#last.then(async () => {
      if (!away || !notify) for (const old of await this.#board.getNotifications()) if (old.tag === AWAY) old.close();
      if (!fresh || !notify || await this.#seen()) return;
      const data: Told = { to: NEEDS_YOU };
      await this.#board.showNotification("Orchard", { body: "Orchard is not answering, so you hear nothing new from it", tag: AWAY, icon: "/icon.svg", data });
    }).catch(() => undefined));
  }

  async #tell(now: Map<string, Need>, fresh: string[], notify: Notify | undefined): Promise<void> {
    const show = (tag: string, things: string[], silent: boolean, old?: Notification) => {
      const left = things.filter((thing) => now.has(thing));
      const notice = notify && noticeOf(left.map((thing) => now.get(thing)!), notify);
      if (!notice) return old?.close();
      const { title, body, to } = notice;
      if (old?.title === title && old.body === body) return undefined;
      return this.#board.showNotification(title, { body, tag, silent, icon: "/icon.svg", data: { things: left, to } satisfies Told });
    };
    for (const old of await this.#board.getNotifications()) {
      const { things } = old.data as Told;
      if (things) await show(old.tag, things, true, old);
      else if (notify ? old.tag === ENDED : old.tag === AWAY) old.close(); // Signed in again, or nothing is wanted.
    }
    if (notify && fresh.length > 0 && !await this.#seen()) await show(JSON.stringify(fresh), fresh, false);
  }
}

/**
 * For a page that finds itself signed out. What was on show belongs to nobody any more. If the session ended
 * by itself, one notification says so, because silence would look as if nothing waits.
 */
export async function tellEnd(board: Board, seen: () => Promise<boolean>, byItself: boolean): Promise<void> {
  for (const old of await board.getNotifications()) if ((old.data as Told).things || old.tag === AWAY) old.close();
  if (!byItself || await seen()) return;
  const data: Told = { to: NEEDS_YOU };
  // Every window says it. The tag makes one of them.
  await board.showNotification("Orchard", { body: "Sign in again to hear what needs you", tag: ENDED, icon: "/icon.svg", data });
}

/** Asks the service worker, which knows every window. One that says nothing counts as "no". */
export async function isSeen(registration: ServiceWorkerRegistration): Promise<boolean> {
  return new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => done(data === true);
    setTimeout(() => done(document.hasFocus()), 2000);
    registration.active?.postMessage("seen?", [port2]);
  });
}

export type Permission = NotificationPermission | "missing";

export const permission = (): Permission => ("Notification" in window && navigator.serviceWorker ? Notification.permission : "missing");

/** What the browser allows. The owner can change it there at any time. */
export const usePermission = (): Permission => useSyncExternalStore((listener) => {
  const stop = new AbortController();
  void navigator.permissions?.query({ name: "notifications" }).then((status) => status.addEventListener("change", listener, { signal: stop.signal })).catch(() => undefined);
  return () => stop.abort();
}, permission);

/** Asks the owner through the browser. Only right after a tap. */
export const askToNotify = (): Promise<NotificationPermission> => Notification.requestPermission();

/**
 * Shows one now. The computer can hold back everything a browser may show, and no page can find that out:
 * the browser says "granted" and counts the notification as shown. Only the owner sees whether it came.
 */
export async function sendTest(): Promise<void> {
  const data: Told = { to: NEEDS_YOU };
  // With `renotify` a second test makes itself heard too. TypeScript's own list does not have it.
  const options: NotificationOptions & { renotify: boolean } = { body: "This is a test. Like this, once something needs you", tag: "test", renotify: true, icon: "/icon.svg", data };
  await (await navigator.serviceWorker.ready).showNotification("Orchard", options);
}
