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
  /** Calls this when another tab kept a key and this one can read it. That can be after the other tab said that a session began. */
  follow(comes: () => void): void;
}

const KEY = "orchard.page-key";
/** Takes as much room as the key, so that storage which is nearly full is noticed too. */
const PROBE = { name: "orchard.probe-key", value: "0".repeat(64) };

/** A browser can refuse to store anything. The key then lasts as long as the page. */
export const inBrowser: Keep = {
  read: () => quietly(() => localStorage.getItem(KEY)) || undefined,
  // One that does not fit must not leave the one before it there, which opens nothing any more.
  write: (key) => { if (!quietly(() => (localStorage.setItem(KEY, key), true))) quietly(() => localStorage.removeItem(KEY)); },
  drop: (key) => void quietly(() => { if (key !== undefined && localStorage.getItem(KEY) === key) localStorage.removeItem(KEY); }),
  works: () => quietly(() => {
    localStorage.setItem(PROBE.name, PROBE.value);
    localStorage.removeItem(PROBE.name);
    return true;
  }) ?? false,
  follow: (comes) => addEventListener("storage", ({ key, newValue }) => { if (key === KEY && newValue) comes(); }),
};

/** For a test, one for each browser. */
export function inMemory(kept?: string): Keep {
  return {
    read: () => kept,
    write: (key) => { kept = key; },
    drop: (key) => { if (kept === key) kept = undefined; },
    works: () => true,
    follow: () => {},
  };
}

function quietly<T>(use: () => T): T | undefined {
  try {
    return use();
  } catch {
    return undefined;
  }
}
