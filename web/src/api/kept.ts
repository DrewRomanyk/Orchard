/**
 * What the owner wrote for a new task, and where it is for, or began to answer to a worker. The Host does not know it yet,
 * so it outlives the page in the browser. It is in this storage as the page's half of the sign-in is (`key.ts`), and goes
 * when the owner signs out.
 */
export interface Kept {
  /** All that this owner left, without what the page `has` already. What another one left goes. */
  read(whose: Whose, has?: (key: string) => boolean): Map<string, unknown>;
  /** Not if another window wrote something there that this page never read. Nobody would know that it is lost. */
  write(whose: Whose, key: string, value: unknown): void;
  /** Whether the page can go without losing this: it is still there, or it was only read here and whoever changed it had read it too. */
  holds(whose: Whose, key: string, value: unknown): boolean;
  /** Takes away what this page read or wrote there last, and leaves what another window wrote since. */
  drop(whose: Whose, key: string): void;
  clear(whose: Pick<Whose, "demo">): void;
}

/** A demo can run where the real one ran before, and its words are nobody's. */
export interface Whose { owner: string; demo: boolean }

/** What the names of these texts begin with. */
export const NEW_TASK = "new task";
/** Holds for which project the owner writes one. */
export const WISH_IN = `${NEW_TASK} in`;

/** What the names of the answers to workers begin with. */
export const ANSWER = "answer ";

/** The number goes up if what stands there means something else, because another version of the page wrote what is there. */
const place = ({ demo }: Pick<Whose, "demo">) => `orchard.${demo ? "demo-" : ""}words.1 `;

/** Of a real browser, or one for a test. */
export function keptIn(storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">): Kept {
  const quietly = <T>(use: (all: ReturnType<typeof storage>) => T): T | undefined => {
    try {
      return use(storage());
    } catch {
      return undefined;
    }
  };
  const text = ({ owner }: Whose, value: unknown) => JSON.stringify({ owner, value });
  const names = (whose: Pick<Whose, "demo">) => quietly((all) => Array.from({ length: all.length }, (_, i) => all.key(i) ?? "").filter((name) => name.startsWith(place(whose)))) ?? [];
  const there = (name: string) => quietly((all) => all.getItem(name)) ?? undefined;
  /** What this page knows to have been there, and whether it only read it. */
  const last = new Map<string, { text: string; read: boolean }>();
  const remove = (name: string) => {
    last.delete(name);
    quietly((all) => all.removeItem(name));
  };
  return {
    read: (whose, has = () => false) => new Map(names(whose).flatMap((name): [string, unknown][] => {
      const key = name.slice(place(whose).length);
      const found = there(name) ?? "";
      const kept = quietly(() => JSON.parse(found) as { owner?: string; value?: unknown } | null);
      if (kept?.owner === whose.owner && kept.value !== undefined) {
        if (has(key)) return [];
        last.set(name, { text: found, read: true });
        return [[key, kept.value]];
      }
      remove(name);
      return [];
    })),
    write: (whose, key, value) => {
      const name = place(whose) + key;
      const [now, next, known] = [there(name), text(whose, value), last.get(name)];
      // From now on it is more than what this page read, also if this one does not get there.
      if (known) known.read = false;
      if (now !== undefined && now !== known?.text && now !== next) return;
      quietly((all) => { all.setItem(name, next); last.set(name, { text: next, read: false }); });
    },
    holds: (whose, key, value) => {
      const name = place(whose) + key;
      const [mine, known] = [text(whose, value), last.get(name)];
      return there(name) === mine || (known?.read === true && known.text === mine);
    },
    drop: (whose, key) => {
      const name = place(whose) + key;
      if (there(name) === last.get(name)?.text) remove(name);
      last.delete(name);
    },
    clear: (whose) => {
      names(whose).forEach(remove);
      for (const name of last.keys()) if (name.startsWith(place(whose))) last.delete(name);
    },
  };
}

export const wordsInBrowser: Kept = keptIn(() => localStorage);
/** Answers belong to their tab, because another one may answer the same question differently. */
export const answersInTab: Kept = keptIn(() => sessionStorage);

/** It keeps nothing, so nobody is told that it does. */
export const keptNowhere: Kept = { read: () => new Map(), write: () => {}, holds: () => false, drop: () => {}, clear: () => {} };
