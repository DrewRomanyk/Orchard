/**
 * What the owner wrote for a new task or initiative, and where it is for, or began to answer to a worker. The Host does not
 * know it yet, so it outlives the page in the browser. It is in this storage as the page's half of the sign-in is
 * (`key.ts`), and goes when the owner signs out.
 */
export interface Kept {
  /** All that this owner left. What another one left goes. */
  read(whose: Whose): Map<string, unknown>;
  /** False if it lasts only as long as the page. */
  write(whose: Whose, key: string, value: unknown): boolean;
  /** Leaves what another window wrote since. */
  drop(whose: Whose, key: string, was: unknown): void;
  clear(whose: Pick<Whose, "demo">): void;
}

/** A demo can run where the real one ran before, and its words are nobody's. */
export interface Whose { owner: string; demo: boolean }

/** What the names of these texts begin with. */
export const NEW_TASK = "new task";
/** Holds for which project the owner writes one. */
export const WISH_IN = `${NEW_TASK} in`;

/** What the owner says about an initiative that they want. */
export const NEW_INITIATIVE = "new initiative";

/** Whether the owner writes this for something new. */
export const isWish = (key: string): boolean => key.startsWith(NEW_TASK) || key.startsWith(NEW_INITIATIVE);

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
  const remove = (name: string) => void quietly((all) => all.removeItem(name));
  return {
    read: (whose) => new Map(names(whose).flatMap((name): [string, unknown][] => {
      const kept = quietly((all) => JSON.parse(all.getItem(name) ?? "") as { owner?: string; value?: unknown } | null);
      if (kept?.owner === whose.owner && kept.value !== undefined) return [[name.slice(place(whose).length), kept.value]];
      remove(name);
      return [];
    })),
    write: (whose, key, value) => quietly((all) => { all.setItem(place(whose) + key, text(whose, value)); return true; }) ?? false,
    drop: (whose, key, was) => { if (quietly((all) => all.getItem(place(whose) + key)) === text(whose, was)) remove(place(whose) + key); },
    clear: (whose) => names(whose).forEach(remove),
  };
}

export const wordsInBrowser: Kept = keptIn(() => localStorage);
/** Answers belong to their tab, because another one may answer the same question differently. */
export const answersInTab: Kept = keptIn(() => sessionStorage);

/** It keeps nothing, so nobody is told that it does. */
export const keptNowhere: Kept = { read: () => new Map(), write: () => false, drop: () => {}, clear: () => {} };
