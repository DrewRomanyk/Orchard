/**
 * What the owner wrote for a new task or initiative, and where it is for, or began to answer to a worker. The Host does not
 * know it yet, so it outlives the page in the browser. It is in this storage as the page's half of the sign-in is
 * (`key.ts`), and goes when the owner signs out.
 *
 * All that belongs to the same words is one record: what was chosen for them, for which project they are and the tap that sent
 * them. So it is kept whole or not at all, and by one window: no other one can add its part to words that it does not show.
 */
export interface Kept {
  /** All that this owner left, without that of which the page `has` words of its own. What another one left goes. */
  read(whose: Whose, has?: (words: string) => boolean): Map<string, Written>;
  /**
   * Puts these parts in the place of what stands there, or takes that away if nothing is left. Not if another window wrote
   * something there that this page never read: nobody would know that it is lost. If the page says by itself for which `project`
   * these words are, that is no writing, and it brings nothing back that is gone.
   */
  write(whose: Whose, words: string, parts: Parts, project?: boolean): void;
  /** Whether the page can go without losing any of this: it is still there, or it was only read here and whoever changed it had read it too. */
  holds(whose: Whose, words: string, parts: Parts): boolean;
  /** Takes away what `goes`, whoever wrote or reads it. */
  forget(whose: Pick<Whose, "demo">, goes: (one: Pick<Written, "began">) => boolean): void;
}

/** A demo can run where the real one ran before, and its words are nobody's. */
export interface Whose { owner: string; demo: boolean }

/**
 * `began` is the number of the session in which the owner wrote it, as the Host gives it, and all that belongs to the same words
 * has the same one. Words, what was chosen for them and the tap that sent them have the same `mark`, which is a new one each
 * time that somebody writes. Pages from before 2026-12-29 said neither.
 */
export interface Written { value: unknown; began?: number | undefined; mark?: string | undefined }

/** By their names. */
export type Parts = ReadonlyMap<string, Written>;

/** What the names of these texts begin with. */
export const NEW_TASK = "new task";
/** Holds for which project these words are. */
export const inOf = (words: string): string => `${words} in`;
/** The same for a new task. */
export const WISH_IN = inOf(NEW_TASK);
/** What the owner chose for a new task beside their words. */
export const startOf = (words: string): string => `${words} start`;
/** The same beside a thread that becomes one. */
export const turnOf = (words: string): string => `${words} turn`;
/** What happens with them if the agent is at work. */
export const wayOf = (words: string): string => `${words} way`;
const BESIDE = ["start", "turn", "way", "sent", "begun"];
const ENDS = new RegExp(` (in|${BESIDE.join("|")})$`);
/** The words that this belongs to. */
export const wordsOf = (key: string): string => key.replace(ENDS, "");
export const isTap = (key: string): boolean => / (sent|begun)$/.test(key);
/** All names that belong to these words, the project last. */
export const partsOf = (words: string): string[] => [words, ...BESIDE.map((end) => `${words} ${end}`), inOf(words)];

/** What the owner says about an initiative that they want. */
export const NEW_INITIATIVE = "new initiative";

/** Whether the owner writes this for something new. */
export const isWish = (key: string): boolean => key.startsWith(NEW_TASK) || key.startsWith(NEW_INITIATIVE);

/** What the names of the answers to workers begin with. */
export const ANSWER = "answer ";

/** The number goes up if what stands there means something else, because another version of the page wrote what is there. */
const place = ({ demo }: Pick<Whose, "demo">, version = 2) => `orchard.${demo ? "demo-" : ""}words.${version} `;

type Part = Pick<Written, "value" | "mark">;
interface Stored extends Partial<Part> { owner?: string; began?: number; beside?: Record<string, Part>; in?: unknown }

/** Of a real browser, or one for a test. */
export function keptIn(storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">): Kept {
  const quietly = <T>(use: (all: ReturnType<typeof storage>) => T): T | undefined => {
    try {
      return use(storage());
    } catch {
      return undefined;
    }
  };
  const parsed = (text: string | undefined): Stored => quietly(() => JSON.parse(text ?? "") as Stored | null) ?? {};
  /** Without the project: another window may say that anew for the same words, and nothing is lost then. */
  const rest = (text: string | undefined) => {
    const { owner, began, value, mark, beside } = parsed(text);
    return text && JSON.stringify([owner, began, value, mark, beside]);
  };
  /** Nothing if nothing but the project is there. */
  const written = ({ owner }: Whose, words: string, parts: Parts): string | undefined => {
    const all = partsOf(words).slice(0, -1).flatMap((key) => { const one = parts.get(key); return one ? [{ key, ...one }] : []; });
    if (!all[0]) return undefined;
    const beside = all.filter(({ key }) => key !== words).map(({ key, value, mark }) => [key.slice(words.length + 1), { value, mark }] as const);
    const own = parts.get(words);
    return JSON.stringify({ owner, value: own?.value, began: all[0].began, mark: own?.mark, ...(beside.length > 0 && { beside: Object.fromEntries(beside) }), in: parts.get(inOf(words))?.value });
  };
  const found = (words: string, { value, began, mark, beside, in: project }: Stored): Map<string, Written> => new Map(
    [[words, { value, mark }] as const, ...BESIDE.map((end) => [`${words} ${end}`, beside?.[end]] as const), [inOf(words), { value: project, mark: undefined }] as const]
      .flatMap(([key, one]) => (one?.value === undefined ? [] : [[key, { value: one.value, began, mark: one.mark }] as const])));
  const names = (from: string) => quietly((all) => Array.from({ length: all.length }, (_, i) => all.key(i) ?? "").filter((name) => name.startsWith(from))) ?? [];
  const there = (name: string) => quietly((all) => all.getItem(name)) ?? undefined;
  const put = (name: string, text: string) => quietly((all) => { all.setItem(name, text); return true; }) ?? false;
  /** What this page knows to have been there, and whether it only read it. */
  const last = new Map<string, { text: string; read: boolean }>();
  const remove = (name: string) => {
    last.delete(name);
    quietly((all) => all.removeItem(name));
  };
  /**
   * Pages from before 2026-12-29 kept each part by itself. If newer words stand in that place, the older ones wait until those
   * are gone. This can go once nobody has a browser that was last open before then.
   */
  const bringOver = (whose: Whose) => {
    const from = place(whose, 1);
    for (const [words, all] of Map.groupBy(names(from), (name) => wordsOf(name.slice(from.length)))) {
      const was = all.map((name) => [name, there(name) ?? ""] as const);
      const mine = was.filter(([, text]) => parsed(text).owner === whose.owner);
      if (mine.length > 0 && there(place(whose) + words) !== undefined) continue;
      const next = written(whose, words, new Map(mine.flatMap(([name, text]) => { const { value } = parsed(text); return value === undefined ? [] : [[name.slice(from.length), { value }]]; })));
      // First, so that there is room for it.
      for (const name of all) remove(name);
      if (next && !put(place(whose) + words, next)) for (const [name, text] of mine) put(name, text);
    }
  };
  return {
    read: (whose, has = () => false) => {
      bringOver(whose);
      return new Map(names(place(whose)).flatMap((name) => {
        const words = name.slice(place(whose).length);
        const text = there(name) ?? "";
        const parts = found(words, parsed(text));
        if (parsed(text).owner !== whose.owner || !written(whose, words, parts)) {
          remove(name);
          return [];
        }
        if (has(words)) return [];
        last.set(name, { text, read: true });
        return [...parts];
      }));
    },
    write: (whose, words, parts, project = false) => {
      const name = place(whose) + words;
      const [now, next, known] = [there(name), written(whose, words, parts), last.get(name)];
      const others = now !== undefined && rest(now) !== rest(known?.text);
      if (!next) {
        if (others) last.delete(name);
        else remove(name);
        return;
      }
      const onlyProject = project && known !== undefined && rest(next) === rest(known.text);
      if (onlyProject && now === undefined) return;
      // From now on it is more than what this page read, also if this one does not get there.
      if (known && !onlyProject) known.read = false;
      if (others) return;
      const text = put(name, next) ? next : now;
      if (text !== undefined) last.set(name, { text, read: known?.read ?? false });
    },
    holds: (whose, words, parts) => {
      const name = place(whose) + words;
      const [now, next, known] = [there(name), written(whose, words, parts), last.get(name)];
      // If nobody else wrote since, another project there means that there was no room for this one.
      if (rest(now) === rest(next)) return now !== known?.text || JSON.stringify(parsed(now).in) === JSON.stringify(parts.get(inOf(words))?.value);
      return known?.read === true;
    },
    forget: (whose, goes) => [...names(place(whose, 1)), ...names(place(whose))].filter((name) => goes({ began: parsed(there(name)).began })).forEach(remove),
  };
}

export const wordsInBrowser: Kept = keptIn(() => localStorage);
/** Answers belong to their tab, because another one may answer the same question differently. */
export const answersInTab: Kept = keptIn(() => sessionStorage);

/** It keeps nothing, so nobody is told that it does. */
export const keptNowhere: Kept = { read: () => new Map(), write: () => {}, holds: () => false, forget: () => {} };
