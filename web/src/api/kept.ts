/**
 * What the owner wrote for a new task or initiative, and where it is for, or began to answer to a worker. The Host does not
 * know it yet, so it outlives the page in the browser. It is in this storage as the page's half of the sign-in is
 * (`key.ts`), and goes when the owner signs out.
 */
export interface Kept {
  /** All that this owner left, without what the page `has` already. What another one left goes. */
  read(whose: Whose, has?: (key: string) => boolean): Map<string, Written>;
  /** Not if another window wrote something there that this page never read, unless it may go `over` that. Nobody would know that it is lost. */
  write(whose: Whose, key: string, written: Written, over?: boolean): void;
  /** Whether the page can go without losing this: it is still there, or it was only read here and whoever changed it had read it too. */
  holds(whose: Whose, key: string, written: Written): boolean;
  /** Whether this very thing stands there now. */
  stands(whose: Whose, key: string, written: Written): boolean;
  /** Whether there was no room for what this page wrote there last. */
  noRoom(whose: Whose, key: string): boolean;
  /** Takes away what this page read or wrote there last, and leaves what another window wrote since. */
  drop(whose: Whose, key: string): void;
  /** Takes away what `goes`, whoever wrote or reads it. */
  forget(whose: Pick<Whose, "demo">, goes: (one: Written) => boolean): void;
}

/** A demo can run where the real one ran before, and its words are nobody's. */
export interface Whose { owner: string; demo: boolean }

/**
 * `began` is the number of the session in which the owner wrote it, as the Host gives it. Words, what was chosen for them and
 * the tap that sent them have the same `mark`, which is a new one each time that somebody writes. Pages from before 2026-12-29
 * said neither.
 */
export interface Written { value: unknown; began?: number | undefined; mark?: string | undefined }

/** What the names of these texts begin with. */
export const NEW_TASK = "new task";
/** Holds for which project the owner writes one. */
export const WISH_IN = `${NEW_TASK} in`;
/** What the owner chose for a new task beside their words. */
export const startOf = (key: string): string => `${key} start`;
/** The words that this was chosen for, or that this tap sent. */
export const wordsOf = (key: string): string => key.replace(/ (in|start|sent|begun)$/, "");
export const isTap = (key: string): boolean => / (sent|begun)$/.test(key);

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
  const parsed = (text: string | undefined) => quietly(() => JSON.parse(text ?? "") as Partial<Written & Whose> | null) ?? undefined;
  /** In whichever session it was written. The same words of another window have another mark, and go when that one sends them. */
  const says = (text: string | undefined, { owner }: Whose, { value, mark }: Written) => {
    const kept = parsed(text);
    return kept !== undefined && kept.owner === owner && kept.mark === mark && JSON.stringify(kept.value) === JSON.stringify(value);
  };
  const names = (whose: Pick<Whose, "demo">) => quietly((all) => Array.from({ length: all.length }, (_, i) => all.key(i) ?? "").filter((name) => name.startsWith(place(whose)))) ?? [];
  const there = (name: string) => quietly((all) => all.getItem(name)) ?? undefined;
  /** What this page knows to have been there, and whether it only read it. */
  const last = new Map<string, { text: string; read: boolean }>();
  const full = new Set<string>();
  const remove = (name: string) => {
    last.delete(name);
    quietly((all) => all.removeItem(name));
  };
  const stands = (whose: Whose, key: string, written: Written) => says(there(place(whose) + key), whose, written);
  return {
    read: (whose, has = () => false) => new Map(names(whose).flatMap((name): [string, Written][] => {
      const key = name.slice(place(whose).length);
      const found = there(name) ?? "";
      const kept = parsed(found);
      if (kept?.owner === whose.owner && kept.value !== undefined) {
        if (has(key)) return [];
        last.set(name, { text: found, read: true });
        return [[key, { value: kept.value, began: kept.began, mark: kept.mark }]];
      }
      remove(name);
      return [];
    })),
    write: (whose, key, { value, began, mark }, over = false) => {
      const name = place(whose) + key;
      const [now, next, known] = [there(name), JSON.stringify({ owner: whose.owner, value, began, mark }), last.get(name)];
      // From now on it is more than what this page read, also if this one does not get there.
      if (known) known.read = false;
      full.delete(name);
      if (!over && now !== undefined && now !== known?.text) return;
      full.add(name);
      quietly((all) => { all.setItem(name, next); last.set(name, { text: next, read: false }); full.delete(name); });
    },
    holds: (whose, key, written) => {
      const known = last.get(place(whose) + key);
      return stands(whose, key, written) || (known?.read === true && says(known.text, whose, written));
    },
    stands,
    noRoom: (whose, key) => full.has(place(whose) + key),
    drop: (whose, key) => {
      const name = place(whose) + key;
      if (there(name) === last.get(name)?.text) remove(name);
      last.delete(name);
    },
    forget: (whose, goes) => names(whose).filter((name) => {
      const { value, began, mark } = parsed(there(name)) ?? {};
      return goes({ value, began, mark });
    }).forEach(remove),
  };
}

export const wordsInBrowser: Kept = keptIn(() => localStorage);
/** Answers belong to their tab, because another one may answer the same question differently. */
export const answersInTab: Kept = keptIn(() => sessionStorage);

/** It keeps nothing, so nobody is told that it does. */
export const keptNowhere: Kept = { read: () => new Map(), write: () => {}, holds: () => false, stands: () => false, noRoom: () => false, drop: () => {}, forget: () => {} };
