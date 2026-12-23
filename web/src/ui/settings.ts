import { useSyncExternalStore } from "react";
import { clock } from "./words.ts";

// What the owner chose for how the page looks. The Host has no place for it yet, so it stays in this
// browser, also after signing out. This is the only module that keeps anything there. Once the Host keeps
// settings, only `read` and `choose` change.

export interface Settings {
  /** As the system if there is none. */
  scheme?: "light" | "dark";
  /** Orchard's own if there is none. theme.css has their colors. */
  theme?: "lake" | "stone";
  /** As this browser's language writes the time if there is none. */
  hours?: 12 | 24;
}

const KEY = "orchard.settings";

/** What is kept may be from another version, or changed by hand. Only values known here count. */
export function known(text: string | null): Settings {
  let kept: Record<string, unknown> = {};
  try {
    kept = Object(JSON.parse(text ?? "{}"));
  } catch { /* It is not ours. */ }
  const { scheme, theme, hours } = kept;
  return {
    ...(scheme === "light" || scheme === "dark" ? { scheme } : {}),
    ...(theme === "lake" || theme === "stone" ? { theme } : {}),
    ...(hours === 12 || hours === 24 ? { hours } : {}),
  };
}

/** A browser can refuse to keep anything. The choice then holds until the page is closed. */
function read(): Settings {
  try {
    return known(localStorage.getItem(KEY));
  } catch {
    return {};
  }
}

let settings: Settings = {};
const listeners = new Set<() => void>();

function use(next: Settings): void {
  settings = next;
  for (const name of ["scheme", "theme"] as const) {
    if (next[name]) document.documentElement.dataset[name] = next[name];
    else delete document.documentElement.dataset[name];
  }
  for (const listener of listeners) listener();
}

/** Before the page is drawn. Other tabs follow what is chosen in one. */
export function openSettings(): void {
  use(read());
  addEventListener("storage", (event) => {
    if (event.key === KEY || event.key === null) use(read());
  });
}

export function choose(change: { [K in keyof Settings]: Settings[K] | undefined }): void {
  const next = known(JSON.stringify({ ...settings, ...change }));
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch { /* See `read`. */ }
  use(next);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useSettings = (): Settings => useSyncExternalStore(subscribe, () => settings, () => settings);

/** Writes a time the way the owner chose. Every time on the page comes from here. */
export function useClock(): (at: string | Date) => string {
  const { hours } = useSettings();
  return (at) => clock(at, hours);
}
