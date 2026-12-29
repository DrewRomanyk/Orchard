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
  /** Whether the one session began after the other here. Of what nobody knows any more, nothing is newer. */
  isNewer(one: string, other: string): boolean;
}

const KEY = "orchard.page-key";
/** Holds the keys of the last sessions that began in this browser. They open nothing without their cookie either. */
const ORDER = "orchard.sessions";
/** The Host has no more at once. */
const MOST = 8;
/** Takes as much room as the key, so that storage which is nearly full is noticed too. */
const PROBE = { name: "orchard.probe-key", value: "0".repeat(64) };

/** A browser can refuse to store anything. What this holds then lasts as long as the page. */
export function keepIn(storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">): Keep {
  const stored = () => (quietly(() => storage().getItem(ORDER)) ?? "").split(" ").filter(Boolean);
  const after = (all: string[], key: string) => (all.includes(key) ? all : [...all, key].slice(-MOST));
  /** What this page met itself. */
  let met: string[] = [];
  /** None that is there now began before one that was noted. */
  const note = (key: string) => {
    met = after(met, key);
    const all = stored();
    if (!all.includes(key)) quietly(() => storage().setItem(ORDER, after(all, key).join(" ")));
  };
  const read = () => {
    const key = quietly(() => storage().getItem(KEY)) || undefined;
    if (key !== undefined) note(key);
    return key;
  };
  return {
    read,
    write: (key) => {
      read(); // Notes the one before.
      quietly(() => storage().setItem(KEY, key));
      note(key);
    },
    drop: (key) => void quietly(() => { if (key !== undefined && storage().getItem(KEY) === key) storage().removeItem(KEY); }),
    works: () => quietly(() => {
      storage().setItem(PROBE.name, PROBE.value);
      storage().removeItem(PROBE.name);
      return true;
    }) ?? false,
    isNewer: (one, other) => [stored(), met].some((all) => all.includes(other) && all.indexOf(one) > all.indexOf(other)),
  };
}

export const inBrowser: Keep = keepIn(() => localStorage);

/** Lasts as long as the page. */
export function inMemory(): Keep {
  const all = new Map<string, string>();
  return keepIn(() => ({ getItem: (name) => all.get(name) ?? null, setItem: (name, value) => void all.set(name, value), removeItem: (name) => void all.delete(name) }));
}

function quietly<T>(use: () => T): T | undefined {
  try {
    return use();
  } catch {
    return undefined;
  }
}
