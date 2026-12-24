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
  /** Whether the next page can read it. */
  works(): boolean;
}

const KEY = "orchard.page-key";
const PROBE = "orchard.probe";

/** A browser can refuse to store anything. The key then lasts as long as the page. */
export const inBrowser: Keep = {
  read: () => quietly(() => localStorage.getItem(KEY)) || undefined,
  write: (key) => void quietly(() => localStorage.setItem(KEY, key)),
  drop: (key) => void quietly(() => { if (key !== undefined && localStorage.getItem(KEY) === key) localStorage.removeItem(KEY); }),
  works: () => quietly(() => {
    localStorage.setItem(PROBE, "1");
    localStorage.removeItem(PROBE);
    return true;
  }) ?? false,
};

/** For a test, one for each browser. */
export function inMemory(kept?: string): Keep {
  return {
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
