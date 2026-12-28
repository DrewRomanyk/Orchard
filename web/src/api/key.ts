/**
 * The half of the sign-in that the page keeps. A browser sends the cookie, the other half, to every
 * local server at Orchard's name, whatever its port. This storage belongs to the port too. Neither
 * opens anything alone.
 */
export interface Keep {
  read(): string | undefined;
  write(key: string): void;
  /** Leaves a key of a newer session, which another tab may have kept since. */
  drop(key: string | undefined): void;
  /** The key of the session that the owner is signing out of, for as long as no page knows whether the Host heard it. */
  leaving(): string | undefined;
  leave(key: string | undefined): void;
  /** Whether the next page can read it. */
  works(): boolean;
}

const KEY = "orchard.page-key";
const LEAVING = "orchard.leaving";
/** Takes as much room as the key, so that storage which is nearly full is noticed too. */
const PROBE = { name: "orchard.probe-key", value: "0".repeat(64) };

/** A browser can refuse to store anything. The key then lasts as long as the page. */
export const inBrowser: Keep = {
  read: () => quietly(() => localStorage.getItem(KEY)) || undefined,
  write: (key) => void quietly(() => localStorage.setItem(KEY, key)),
  drop: (key) => void quietly(() => { if (key !== undefined && localStorage.getItem(KEY) === key) localStorage.removeItem(KEY); }),
  leaving: () => quietly(() => localStorage.getItem(LEAVING)) || undefined,
  leave: (key) => void quietly(() => key === undefined ? localStorage.removeItem(LEAVING) : localStorage.setItem(LEAVING, key)),
  works: () => quietly(() => {
    localStorage.setItem(PROBE.name, PROBE.value);
    localStorage.removeItem(PROBE.name);
    return true;
  }) ?? false,
};

/** For a test, one for each browser. */
export function inMemory(kept?: string): Keep {
  let leaving: string | undefined;
  return {
    leaving: () => leaving,
    leave: (key) => { leaving = key; },
    read: () => kept,
    write: (key) => { kept = key; },
    drop: (key) => { if (kept === key) kept = undefined; },
    works: () => true,
  };
}

function quietly<T>(use: () => T): T | undefined {
  try {
    return use();
  } catch {
    return undefined;
  }
}
