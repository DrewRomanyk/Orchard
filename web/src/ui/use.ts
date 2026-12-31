import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { same, type Host, type Loaded, type Read } from "../api/host.ts";
import type { Command, Refusal } from "../api/types.ts";
import { arrive, closed, placing, title, writesElsewhere } from "./focus.ts";
import { parse, stepping } from "./route.ts";
import { FRAME, Troubles } from "./trouble.ts";

export const HostContext = createContext<Host | undefined>(undefined);
export interface Voice {
  /** Read out by screen readers. */
  say: (text: string) => void;
  troubles: Troubles;
}

export const VoiceContext = createContext<Voice>({ say: () => {}, troubles: new Troubles() });
/** Tells a screen reader what a tap did that asked the Host nothing. */
export const useSay = (): Voice["say"] => useContext(VoiceContext).say;

/** Told of each change from inside that has happened, as a window is that closes then. */
export const DoneContext = createContext<((how: "done" | "goes_on" | "unknown") => void) | undefined>(undefined);

export function useHost(): Host {
  const host = useContext(HostContext);
  if (!host) throw new Error("No Host");
  return host;
}

export function useStatus() {
  const host = useHost();
  return useSyncExternalStore(host.subscribe, host.status, host.status);
}

/** The text once the owner has stopped typing, so that a question is about a whole path. */
export function useSettled(text: string): string {
  const [settled, settle] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => settle(text), 300);
    return () => clearTimeout(timer);
  }, [text]);
  return settled;
}

/** Whether this is a demo, which must not look like real work. */
export function useDemo(): boolean {
  const { phase } = useStatus();
  return phase.kind === "signed_in" && phase.demo;
}

/** True while what stands here can be from before the owner's own last change. */
export function useRenewing(): boolean {
  const host = useHost();
  return useSyncExternalStore(host.subscribe, host.isRenewing, host.isRenewing);
}

/** Another number means that what is different now comes from somebody else, also in that time. */
export function useNews(): number {
  const host = useHost();
  return useSyncExternalStore(host.subscribe, host.news, host.news);
}

export function useRead<T>(path: Read<T> | undefined): Loaded<T> {
  const host = useHost();
  const snapshot = () => host.peek(path);
  const loaded = useSyncExternalStore(host.subscribe, snapshot, snapshot);
  useEffect(() => (path === undefined ? undefined : host.watch(path)), [host, path]);
  return loaded;
}

/** The same for as many as there are at the moment. One that is slow does not hold up the others. */
export function useReads<T>(paths: Read<T>[]): Loaded<T>[] {
  const host = useHost();
  const all = paths.join(" ");
  const kept = useRef<Loaded<T>[]>([]);
  const snapshot = () => {
    const now = paths.map((path) => host.peek(path));
    if (now.length !== kept.current.length || now.some((one, i) => one !== kept.current[i])) kept.current = now;
    return kept.current;
  };
  useEffect(() => {
    const ends = all.split(" ").filter(Boolean).map((path) => host.watch(path));
    return () => ends.forEach((end) => end());
  }, [host, all]);
  return useSyncExternalStore(host.subscribe, snapshot, snapshot);
}

export interface File {
  /** For a picture or a video. It is gone with what shows it. */
  url?: string;
  /** For everything that is text. */
  text?: string;
  failed: boolean;
  again: () => void;
}

/** What a worker attached. It asks once more by itself when Orchard answers again. */
export function useFile(id: number): File {
  const host = useHost();
  const { online } = useStatus();
  const [tries, again] = useState(0);
  const [got, take] = useState<{ id: number; url?: string; text?: string; failed: boolean }>();
  useEffect(() => {
    if (!online) return;
    let url: string | undefined;
    let gone = false;
    void host.file(id).then(async (blob) => {
      const text = blob?.type.startsWith("text/plain") ? await blob.text() : undefined;
      if (gone) return;
      if (blob && text === undefined) url = URL.createObjectURL(blob);
      take({ id, failed: !blob, ...(url !== undefined && { url }), ...(text !== undefined && { text }) });
    });
    return () => { gone = true; if (url !== undefined) URL.revokeObjectURL(url); };
  }, [host, id, online, tries]);
  return { ...(got?.id === id ? got : { failed: false }), again: () => { take(undefined); again(tries + 1); } };
}

/** Whether each of these was answered or refused, for what has to appear in one piece. What one `said` can lead to others. */
export function useAnswered(of: (said: <T>(path: Read<T>) => T | undefined) => Read<unknown>[]): boolean {
  const host = useHost();
  const all = () => of((path) => host.peek(path).value);
  const snapshot = () => {
    const open = all().filter((path) => { const { value, refusal } = host.peek(path); return value === undefined && refusal === undefined; });
    return open.join(" ");
  };
  const open = useSyncExternalStore(host.subscribe, snapshot, snapshot);
  const paths = [...new Set(all())].join(" ");
  useEffect(() => {
    const ends = paths.split(" ").filter(Boolean).map((path) => host.watch(path));
    // What nobody watches is read again, so whoever comes next begins before these end.
    return () => queueMicrotask(() => ends.forEach((end) => end()));
  }, [host, paths]);
  return open === "";
}

/** Whether GitHub is being asked for this now, or was asked last without an answer. */
export function useLook(path: Read<unknown> | undefined) {
  const host = useHost();
  const snapshot = () => host.look(path);
  return useSyncExternalStore(host.subscribe, snapshot, snapshot);
}

/** Text the owner is writing. Kept by the Host connection, so leaving the page does not lose it. */
export function useDraft<T>(key: string): [T | undefined, (value: T | undefined) => void] {
  const host = useHost();
  const snapshot = () => host.draft<T>(key);
  const value = useSyncExternalStore(host.subscribe, snapshot, snapshot);
  const set = useCallback((next: T | undefined) => host.setDraft(key, next), [host, key]);
  return [value, set];
}

/** Words, and a choice if there is one, that belong to exactly one thing. */
export interface Words {
  about: string;
  text: string;
  /** Position of the chosen option, or -1 for none of them. */
  choice?: number;
  /** Words written for something that has changed since. They are never sent as they are. */
  old?: string;
  older?: string[];
}

/**
 * Words for one wording, result or approval. When that becomes another one, they are kept as an
 * old text, and the owner decides whether they still fit.
 */
export function useWords(key: string, about: string): [Words, (next: Partial<Words>) => void, () => void] {
  const [kept, set] = useDraft<Words>(key);
  const words = wordsAbout(about, kept);
  return [words, (next) => set(withWords(words, next)), () => set(undefined)];
}

/** What of the kept words counts for this wording. */
export const wordsAbout = (about: string, kept: Words | undefined): Words => (!kept ? { about, text: "" }
  : kept.about === about ? kept
  : { about, text: "", ...earlierWords([kept.text, ...passages(kept)].filter((text) => text.trim())) });

export const passages = (words: Words): string[] => words.old ? [words.old, ...words.older ?? []] : [];
export const earlierWords = ([old = "", ...older]: string[]) => ({ old, older });

/** Nothing written and nothing chosen is no draft. */
export function withWords(words: Words, next: Partial<Words>): Words | undefined {
  const all = { ...words, ...next, about: words.about };
  return all.text || all.old || all.choice !== undefined ? all : undefined;
}

export interface Change {
  busy: boolean;
  /** Where a refusal of this button is shown. */
  place: string;
  send: <T, B extends Command>(path: string, body: Omit<B, "requestId">, then: Then<T>) => Promise<void>;
}

export interface Then<T> {
  /** What to say, or how to say it once the answer is known. */
  say: string | ((value: T) => string);
  shows?: Read<T>;
  /** What a repeat is known by, where several forms send to one address. */
  at?: string;
  /** The Host copies a repository first, which can take minutes. */
  copies?: boolean;
  /** Records the ID actually used, including on a retry. */
  onSend?: (requestId: string) => void;
  /** The draft that was sent, or several of them. Each is dropped unless the owner has written more since. */
  sent?: string | readonly string[];
  done?: (value: T) => void;
  /** Orchard said no, so nothing happened. It is not called while nobody knows. */
  refused?: (why: Refusal) => void;
  /** The very same went out before, and nobody knows the end of that. Being signed out says nothing about it, only that nobody looked at this one. */
  again?: boolean;
  /** What happens next, and what to focus. Only if the owner is still where they tapped. */
  next?: (value: T) => void;
  /** Of several, the first that is there. A function gets the answer. */
  focus?: string | readonly string[] | ((value: T) => readonly string[]);
}

/**
 * One button's worth of asking the Host for something. `near` names the area that shows a refusal
 * if the button itself has gone. `keep` holds on to an unconfirmed creation after leaving, so that
 * sending it again cannot create a second one.
 */
export function useChange(near = FRAME, keep = false): Change {
  const host = useHost();
  const { say, troubles } = useContext(VoiceContext);
  const told = useContext(DoneContext);
  const [busy, setBusy] = useState(false);
  const place = useId();
  const used = useRef(new Set<string>());
  useEffect(() => {
    const all = used.current;
    return () => { if (!keep) for (const at of all) host.forget(at); };
  }, [host, keep]);

  const send: Change["send"] = async (path, body, then) => {
    const at = then.at ?? path;
    used.current.add(at);
    setBusy(true);
    troubles.set(undefined);
    const from = location.hash;
    const had = document.activeElement;
    const drafts = [then.sent ?? []].flat().map((key) => [key, host.draft(key)] as const);
    const outcome = await host.change(path, body, then.shows, at, then.copies, then.onSend);
    const stayed = location.hash === from;
    const samePage = parse(location.hash).path.join("/") === parse(from).path.join("/");
    // Also on a page that is unseen behind a panel now, because it comes back as it is.
    setBusy(false);
    if (outcome.kind === "done") {
      say(typeof then.say === "string" ? then.say : then.say(outcome.value));
      for (const [key, draft] of drafts) host.dropDraft(key, draft);
      then.done?.(outcome.value);
      told?.(then.focus === undefined ? "done" : "goes_on");
      if (stayed) then.next?.(outcome.value);
      if (stayed && then.focus && !writesElsewhere(had)) focusOn(typeof then.focus === "function" ? then.focus(outcome.value) : then.focus, host);
    }
    if (outcome.kind === "refused" && !(then.again && outcome.refusal.error === "signed_out")) {
      host.forget(at);
      then.refused?.(outcome.refusal);
    }
    if (outcome.kind === "unknown") told?.("unknown");
    const text = outcome.kind === "refused" ? outcome.refusal.message
      : outcome.kind === "unknown" ? "Orchard did not answer, so it is not known whether this happened. Look at the page once it is back. " +
        "Doing the same thing again here is safe and will not happen twice."
      : undefined;
    if (text) troubles.set(stayed ? { text, places: [place, near], focus: !writesElsewhere(had), at } : { text: samePage ? text : `About the page you left: ${text}`, places: [], focus: false, at });
  };
  return { busy, place, send };
}

/**
 * A creation with no other way to tell whether it arrived. Keep the tap beside the owner's words, even when the
 * form needs no typing. A session can end while the answer is on its way, so write it down before sending.
 */
export function useCreation<T, B extends Command>(path: string, draft: string, at = path) {
  const host = useHost();
  const change = useChange(undefined, true);
  const sending = useSending(at);
  const key = `${draft} sent`;
  const [tap, keep] = useDraft<{ body: Omit<B, "requestId">; requestId: string; written: unknown; label?: string | undefined }>(key);
  const forget = () => keep(undefined);
  const send = (body: Omit<B, "requestId">, then: Omit<Then<T>, "at" | "sent" | "again">, label?: string) => {
    const written = host.draft(draft);
    const one = tap ?? { body, requestId: host.newId(), written, label };
    if (!tap) keep(one);
    host.recall(at, one.body, one.requestId);
    // A repeat still answers the first tap. It must leave anything written since that tap.
    const sent = same(written, one.written) ? [draft, key] : key;
    void change.send<T, B>(path, one.body, {
      ...then, at, sent, again: tap !== undefined,
      // The tap may be all that still holds the choices this form must return.
      refused: (why) => { then.refused?.(why); forget(); },
    });
  };
  return { here: change, change: { ...change, busy: change.busy || sending }, sent: tap?.body, label: tap?.label, unsure: tap !== undefined && !sending, send, forget };
}

/** True while nobody knows whether the creation at this address, or by this form, happened. */
export function useUnsure(at: string): boolean {
  const host = useHost();
  const snapshot = () => host.isUnsure(at) && !host.isBusy(at);
  return useSyncExternalStore(host.subscribe, snapshot, snapshot);
}

/**
 * What a form sent, as long as nobody knows what became of it, also while it goes out again. Whatever the form reads can change
 * meanwhile, so only this may be sent and shown. `Create` sends it.
 */
export function useSent<B extends Command>(at: string): Omit<B, "requestId"> | undefined {
  const host = useHost();
  const snapshot = () => host.sentTo(at) as Omit<B, "requestId"> | undefined;
  return useSyncExternalStore(host.subscribe, snapshot, snapshot);
}

/**
 * What the owner sent there last, from the tap on, also from before this was on the page, and kept once it is known what became of
 * it. The page can show what a tap did before its answer comes or gets lost, and then this says that it is the owner's own.
 */
export function useTapped<B extends Command>(at: string): Omit<B, "requestId"> | undefined {
  const host = useHost();
  const snapshot = () => host.tappedAt(at) as Omit<B, "requestId"> | undefined;
  const now = useSyncExternalStore(host.subscribe, snapshot, snapshot);
  const [last, keep] = useState(now);
  if (now && now !== last) keep(now);
  return now ?? last;
}

/** True while a change is on its way, also one that was sent before the owner left this page and came back. */
export function useSending(at: string): boolean {
  const host = useHost();
  const snapshot = () => host.isBusy(at);
  return useSyncExternalStore(host.subscribe, snapshot, snapshot);
}

/**
 * Moves the focus once the page has caught up with a change and what lay above it is gone, unless a tap took it somewhere
 * else before that. A panel that is done closes with a step back, and until that has come it can hide the page.
 * With a `host` it also waits for something that is drawn only after more reads, however long these take.
 * If the owner was writing in `was`, they go on at the same place in the text.
 */
export function focusOn(id: string | readonly string[], host?: Host, was?: Element | null): void {
  const find = () => [id].flat().map((one) => document.getElementById(one)).find((el) => el?.checkVisibility());
  const from = document.activeElement;
  const move = async () => {
    const step = stepping(), left = step && await leavesDuring(step);
    if (left === "away") return;
    let before: Element | null | undefined;
    const tap = () => { before = document.activeElement; };
    addEventListener("pointerdown", tap, { capture: true, once: true });
    await closed();
    removeEventListener("pointerdown", tap, true);
    const now = document.activeElement;
    if (left && now === left) return;
    if (writesElsewhere(from) || (before !== undefined && now !== before && now !== document.body)) return;
    const el = find();
    if (el) arrive(el, {});
    if (el instanceof HTMLTextAreaElement && was instanceof HTMLTextAreaElement) el.setSelectionRange(was.selectionStart, was.selectionEnd);
    if (!el && host) void focusLater(find, host);
  };
  void move();
}

/** Where a tap or a key of the owner took the focus until this step came, if it did. "away" if they are on another page. */
async function leavesDuring(step: NonNullable<ReturnType<typeof stepping>>): Promise<Element | "away" | undefined> {
  let before: Element | null | undefined;
  const acts = () => { if (before === undefined) before = document.activeElement; };
  const kinds = ["pointerdown", "keydown"];
  for (const kind of kinds) addEventListener(kind, acts, true);
  const { had, away } = await step;
  for (const kind of kinds) removeEventListener(kind, acts, true);
  if (away) return "away";
  return before !== undefined && had && had !== before && had !== document.body ? had : undefined;
}

/** Whatever the owner does meanwhile says that they went on, and then the focus stays with them. */
async function focusLater(find: () => HTMLElement | null | undefined, host: Host): Promise<void> {
  const [from, at] = [document.activeElement, location.hash];
  let wentOn = false;
  // A key that is still held down belongs to the tap before.
  const acts = (event: Event) => { if (!(event instanceof KeyboardEvent && event.repeat)) wentOn = true; };
  const kinds = ["pointerdown", "keydown", "wheel"];
  for (const kind of kinds) addEventListener(kind, acts, { capture: true, passive: true });
  try {
    while (await host.nextArrived()) {
      const now = document.activeElement;
      // The title of a page takes the focus as it comes, which is no step of the owner.
      if (wentOn || location.hash !== at || (now !== from && now !== document.body && now !== title())) return;
      const el = find();
      if (el) return arrive(el, {});
    }
  } finally {
    for (const kind of kinds) removeEventListener(kind, acts, true);
  }
}

/** For what can go by itself, as after a tap in another window: the focus then goes to `to` and not away with it. */
export function useHandsOver(box: RefObject<HTMLElement | null>, to: string | readonly string[]): void {
  useLayoutEffect(() => {
    const own = box.current;
    return () => { if (own?.contains(document.activeElement)) focusOn(to, undefined, document.activeElement); };
  }, [box, to]);
}

/**
 * Keeps the owner's place when the focused row inside `box` moves or goes away by itself.
 * `of` names the row from its element; `find` picks where the focus goes, without scrolling.
 * Leaves the focus alone if the owner moved it somewhere else. `rests` is what the rows are made of: with only
 * some of its news here, a row can stand for a moment where it does not stay.
 */
export function useKeepPlace<T>(
  box: RefObject<HTMLElement | null>,
  of: (el: Element) => T | undefined,
  find: (was: T) => HTMLElement | null | undefined,
  rests: readonly Read<unknown>[],
): void {
  const host = useHost();
  const held = useRef<{ el: Element; was: T } | undefined>(undefined);
  const read = useRef(of);
  read.current = of;

  useLayoutEffect(() => {
    const area = box.current;
    if (!area) return;
    const track = (el: Element | null) => {
      const was = el && area.contains(el) ? read.current(el) : undefined;
      held.current = was === undefined ? undefined : { el: el!, was };
    };
    const onFocusIn = (event: FocusEvent) => {
      // The phone drawer catches focus when its focused child disappears.
      if (held.current && event.target === area.closest("[role=dialog]") && !area.contains(held.current.el)) return;
      track(event.target as Element | null);
    };
    const onFocusOut = (event: FocusEvent) => {
      const row = held.current;
      if (!row || row.el !== event.target) return;
      // Chrome fires focusout before it disconnects a row being removed.
      queueMicrotask(() => {
        if (held.current === row && row.el.isConnected && document.activeElement !== row.el) held.current = undefined;
      });
    };
    track(document.activeElement);
    document.addEventListener("focusin", onFocusIn, true);
    area.addEventListener("focusout", onFocusOut);
    return () => {
      held.current = undefined;
      document.removeEventListener("focusin", onFocusIn, true);
      area.removeEventListener("focusout", onFocusOut);
    };
  }, [box]);

  useLayoutEffect(() => {
    const area = box.current;
    const was = held.current;
    if (!area || !was) return;
    if (area.contains(was.el)) {
      // Keep the last committed order even if siblings moved while focus stayed put.
      if (document.activeElement === was.el) was.was = of(was.el) ?? was.was;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    placing.add(was);
    const move = () => {
      placing.delete(was);
      if (held.current !== was) return;
      held.current = undefined;
      const now = document.activeElement;
      if (now && now !== document.body && now !== area.closest("[role=dialog]")) return;
      find(was.was)?.focus({ preventScroll: true });
    };
    // Each answer that arrives draws the list again and starts this over. After the last one, any open fold settles.
    void host.arrived(rests).then(() => { if (!over) timer = setTimeout(move, 100); });
    return () => {
      over = true;
      placing.delete(was);
      clearTimeout(timer);
    };
  });
}

export function useWide(query = "(min-width: 1000px)"): boolean {
  return useSyncExternalStore(
    (listener) => {
      const media = matchMedia(query);
      media.addEventListener("change", listener);
      return () => media.removeEventListener("change", listener);
    },
    () => matchMedia(query).matches,
    () => true,
  );
}

/** The time, once a minute. */
export function useMinute(): number {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
