import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Host, Loaded, Read } from "../api/host.ts";
import type { Command } from "../api/types.ts";

export const HostContext = createContext<Host | undefined>(undefined);
export interface Voice {
  /** Read out by screen readers. */
  say: (text: string) => void;
  /** Shown until it is dismissed. The frame shows it, because a reload may remove the button that was tapped. */
  warn: (text: string | undefined) => void;
}

export const VoiceContext = createContext<Voice>({ say: () => {}, warn: () => {} });

export function useHost(): Host {
  const host = useContext(HostContext);
  if (!host) throw new Error("No Host");
  return host;
}

export function useStatus() {
  const host = useHost();
  return useSyncExternalStore(host.subscribe, host.status, host.status);
}

export function useRead<T>(path: Read<T> | undefined): Loaded<T> {
  const host = useHost();
  const snapshot = () => host.peek(path);
  const loaded = useSyncExternalStore(host.subscribe, snapshot, snapshot);
  useEffect(() => (path === undefined ? undefined : host.watch(path)), [host, path]);
  return loaded;
}

/** Text the owner is writing. Kept by the Host connection, so leaving the page does not lose it. */
export function useDraft<T>(key: string): [T | undefined, (value: T | undefined) => void] {
  const host = useHost();
  const snapshot = () => host.draft<T>(key);
  const value = useSyncExternalStore(host.subscribe, snapshot, snapshot);
  const set = useCallback((next: T | undefined) => host.setDraft(key, next), [host, key]);
  return [value, set];
}

export interface Change {
  busy: boolean;
  send: <T, B extends Command>(
    path: string,
    body: Omit<B, "requestId">,
    then: { say: string; shows?: Read<T>; done?: (value: T) => void },
  ) => Promise<void>;
}

/** One button's worth of asking the Host for something. */
export function useChange(): Change {
  const host = useHost();
  const { say, warn } = useContext(VoiceContext);
  const [busy, setBusy] = useState(false);
  const used = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const paths = used.current;
    return () => {
      mounted.current = false;
      for (const path of paths) host.forget(path);
    };
  }, [host]);

  const send: Change["send"] = async (path, body, then) => {
    used.current.add(path);
    setBusy(true);
    warn(undefined);
    const outcome = await host.change(path, body, then.shows);
    // The answer may already have removed this button from the page, so `done` still runs.
    if (outcome.kind === "done") {
      say(then.say);
      then.done?.(outcome.value);
    }
    if (mounted.current) setBusy(false);
    if (outcome.kind === "refused") warn(outcome.refusal.message);
    if (outcome.kind === "unknown") {
      warn(
        "Orchard did not answer, so it is not known whether this happened. Look at the page once it is back. " +
          "Doing the same thing again here is safe and will not happen twice.",
      );
    }
  };
  return { busy, send };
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
