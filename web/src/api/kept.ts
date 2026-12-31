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
   * these words are, or takes a part away, that is no writing, and it brings nothing back that is gone.
   *
   * A tap whose end nobody knows has all in itself that went out with it. So once nothing else stands there, another window can
   * put its words in their place, beside the tap. That stays the one of whoever sent it.
   */
  write(whose: Whose, words: string, parts: Parts, project?: boolean): void;
  /**
   * What another window wrote in the place of what this page knew there, if any. From then on this page has read that. Nothing
   * if any of these `parts` is only in the page, unless it went out with their tap.
   */
  catchUp(whose: Whose, words: string, parts: Parts): Parts | undefined;
  /** Whether the page can go without losing any of this: it is still there, if only in the tap that sent it, or it was only read here and whoever changed it had read it too. */
  holds(whose: Whose, words: string, parts: Parts): boolean;
  /** What was only read here stands nowhere else any more, so the page cannot go without losing it. */
  isLast(): void;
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
export interface Written {
  value: unknown;
  began?: number | undefined;
  mark?: string | undefined;
  /** A tap can be all that remains after another window writes beside it. These stay in the browser, outside the request. */
  choices?: { start?: unknown; turn?: unknown };
}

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
const BESIDE = ["start sent", "start", "turn", "way", "sent", "begun"];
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

type Part = Pick<Written, "value" | "mark" | "choices">;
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
  const single = (text: string | undefined): string[] => {
    const { owner, began, value, mark, beside } = parsed(text);
    return Object.entries<Partial<Part>>({ "": { value, mark }, ...beside }).flatMap(([end, one]) => (one?.value === undefined ? [] : [JSON.stringify([owner, began, end, one.value, one.mark, one.choices])]));
  };
  const rest = (text: string | undefined) => text && JSON.stringify(single(text));
  /** Whether nothing stands in the one that is not in the other, just as it is there. */
  const isWithin = (one: string | undefined, other: string | undefined) => { const all = single(other); return single(one).every((part) => all.includes(part)); };
  /** Nothing if nothing but the project is there. */
  const written = ({ owner }: Whose, words: string, parts: Parts): string | undefined => {
    const all = partsOf(words).slice(0, -1).flatMap((key) => { const one = parts.get(key); return one ? [{ key, ...one }] : []; });
    if (!all[0]) return undefined;
    const beside = all.filter(({ key }) => key !== words).map(({ key, value, mark, choices }) => [key.slice(words.length + 1), { value, mark, choices }] as const);
    const own = parts.get(words);
    return JSON.stringify({ owner, value: own?.value, began: all[0].began, mark: own?.mark, ...(beside.length > 0 && { beside: Object.fromEntries(beside) }), in: parts.get(inOf(words))?.value });
  };
  const found = (words: string, { value, began, mark, beside, in: project }: Stored): Map<string, Written> => new Map(
    [[words, { value, mark }] as const, ...BESIDE.map((end) => [`${words} ${end}`, beside?.[end]] as const), [inOf(words), { value: project, mark: undefined }] as const]
      .flatMap(([key, one]) => (one?.value === undefined ? [] : [[key, { value: one.value, began, mark: one.mark, ...("choices" in one && one.choices && { choices: one.choices }) }] as const])));
  const names = (from: string) => quietly((all) => Array.from({ length: all.length }, (_, i) => all.key(i) ?? "").filter((name) => name.startsWith(from))) ?? [];
  const there = (name: string) => quietly((all) => all.getItem(name)) ?? undefined;
  const put = (name: string, text: string) => quietly((all) => { all.setItem(name, text); return true; }) ?? false;
  /**
   * What this page knows to have been there, and whether it only read it. It is `older` if it still stands as pages from before
   * kept it. `beside` names the taps of another window that this page never showed.
   */
  const last = new Map<string, { text: string; read: boolean; older?: boolean; beside?: string[] }>();
  const tapsIn = (text: string | undefined) => Object.entries(parsed(text).beside ?? {}).filter(([end, one]) => isTap(` ${end}`) && one?.value !== undefined);
  const isSame = (a: Part | undefined, b: Part | undefined) => JSON.stringify(a) === JSON.stringify(b);
  /** Those that stand there, by whether this page sent or showed them. */
  const taps = (name: string, now: string | undefined, own: boolean) => {
    const known = last.get(name);
    return tapsIn(now).filter(([end, one]) => own === (known !== undefined && !known.beside?.includes(end) && isSame(parsed(known.text).beside?.[end], one)));
  };
  /** All that is there went out with a tap. */
  const isSent = (text: string) => {
    const { value, mark, beside } = parsed(text);
    const marks = tapsIn(text).map(([, one]) => one.mark);
    return Object.values({ "": { value, mark }, ...beside }).every((one) => one?.value === undefined || one.mark !== undefined && marks.includes(one.mark));
  };
  const without = (text: string, ends: string[]) => {
    const { beside = {}, ...rest } = parsed(text);
    return JSON.stringify({ ...rest, beside: Object.fromEntries(Object.entries(beside).filter(([end]) => !ends.includes(end))) });
  };
  /** What this page writes, beside the taps of others that stand there. With a tap of its own it leaves the place to them. */
  const joined = (whose: Whose, words: string, parts: Parts, now: string | undefined) => {
    const own = written(whose, words, parts);
    const theirs = taps(place(whose) + words, now, false);
    if (theirs.length === 0 || [...parts.keys()].some(isTap)) return { own, next: own, beside: [], inTheWay: theirs.length > 0 };
    const { beside, ...rest } = own === undefined ? { owner: whose.owner, began: parsed(now).began } : parsed(own);
    return { own, next: JSON.stringify({ ...rest, beside: { ...beside, ...Object.fromEntries(theirs) } }), beside: theirs.map(([end]) => end), inTheWay: false };
  };
  const remove = (name: string) => {
    last.delete(name);
    quietly((all) => all.removeItem(name));
  };
  // Pages from before 2026-12-29 kept each part by itself. All that is `older` can go once nobody has a browser that was last open before then.
  const older = (whose: Whose, words: string) => written(whose, words, new Map(partsOf(words).flatMap((key) => {
    const { value } = parsed(there(place(whose, 1) + key));
    return value === undefined ? [] : [[key, { value }]];
  })));
  const removeOlder = (whose: Whose, words: string) => { for (const key of partsOf(words)) remove(place(whose, 1) + key); };
  /** If newer words stand in that place, the older ones wait until those are gone. Without room they stay as they are, and are read there. */
  const bringOver = (whose: Whose): string[] => {
    const from = place(whose, 1);
    for (const name of names(from)) if (parsed(there(name)).owner !== whose.owner) remove(name);
    return [...new Set(names(from).map((name) => wordsOf(name.slice(from.length))))].filter((words) => {
      const [text, waits] = [older(whose, words), there(place(whose) + words) !== undefined];
      const stays = text !== undefined && (waits || !put(place(whose) + words, text));
      if (!stays) removeOlder(whose, words);
      return stays && !waits;
    });
  };
  const standing = (whose: Whose, words: string) => there(place(whose) + words) ?? (last.get(place(whose) + words)?.older ? older(whose, words) : undefined);
  return {
    read: (whose, has = () => false) => {
      const left = bringOver(whose);
      return new Map([...names(place(whose)).map((name) => name.slice(place(whose).length)), ...left].flatMap((words) => {
        const name = place(whose) + words;
        const text = there(name) ?? older(whose, words) ?? "";
        const parts = found(words, parsed(text));
        if (parsed(text).owner !== whose.owner || !written(whose, words, parts)) {
          remove(name);
          return [];
        }
        if (has(words)) return [];
        last.set(name, { text, read: true, older: left.includes(words) });
        return [...parts];
      }));
    },
    write: (whose, words, parts, project = false) => {
      const name = place(whose) + words;
      const [now, known] = [standing(whose, words), last.get(name)];
      const { own, next, beside, inTheWay } = joined(whose, words, parts, now);
      const others = now !== undefined && (inTheWay || !isWithin(now, known?.text) && !(own !== undefined && beside.length > 0 && isSent(now)));
      if (others) {
        // What this page sent goes also from beside the words that another window wrote since.
        const gone = taps(name, now, true).map(([end]) => end).filter((end) => !parts.has(`${words} ${end}`));
        if (gone.length > 0) put(name, without(now, gone));
      }
      if (!next) {
        if (known?.older && !others) removeOlder(whose, words);
        if (others) last.delete(name);
        else remove(name);
        return;
      }
      // To take a part away is no writing either: another window may let go of a tap that arrives after all.
      const adds = known === undefined || !(rest(next) === rest(known.text) ? project : isWithin(next, known.text));
      if (!adds && now === undefined) return;
      // From now on it is more than what this page read, also if this one does not get there.
      if (known && adds) known.read = false;
      if (others) return;
      const isKept = put(name, next);
      // A failed write never showed this page the tap that stood there.
      if (!isKept && !isWithin(now, known?.text)) return;
      if (isKept && known?.older) removeOlder(whose, words);
      const text = isKept ? next : now;
      if (text !== undefined) last.set(name, { text, read: (known?.read ?? false) && (isKept || project), older: !isKept && known?.older === true, beside: isKept ? beside : known?.beside ?? [] });
    },
    catchUp: (whose, words, parts) => {
      const name = place(whose) + words;
      const [now, known] = [standing(whose, words), last.get(name)];
      const own = written(whose, words, parts);
      if (now === undefined || !known || isWithin(now, known.text) || own && !isWithin(own, known.text) && !isSent(own)) return undefined;
      last.set(name, { text: now, read: true, beside: taps(name, now, false).map(([end]) => end) });
      return found(words, parsed(now));
    },
    holds: (whose, words, parts) => {
      const name = place(whose) + words;
      const [now, known] = [standing(whose, words), last.get(name)];
      const { own, next } = joined(whose, words, parts, now);
      // If nobody else wrote since, another project there means that there was no room for this one.
      if (rest(now) === rest(next)) return now !== known?.text || JSON.stringify(parsed(now).in) === JSON.stringify(parts.get(inOf(words))?.value);
      const sent = tapsIn(own);
      return known?.read === true || own !== undefined && sent.length > 0 && isSent(own) && sent.every(([end, one]) => isSame(parsed(now).beside?.[end], one));
    },
    isLast: () => { for (const one of last.values()) one.read = false; },
    forget: (whose, goes) => [...names(place(whose, 1)), ...names(place(whose))].filter((name) => goes({ began: parsed(there(name)).began })).forEach(remove),
  };
}

export const wordsInBrowser: Kept = keptIn(() => localStorage);
/** Answers belong to their tab, because another one may answer the same question differently. */
export const answersInTab: Kept = keptIn(() => sessionStorage);

/** It keeps nothing, so nobody is told that it does. */
export const keptNowhere: Kept = { read: () => new Map(), write: () => {}, catchUp: () => undefined, holds: () => false, isLast: () => {}, forget: () => {} };
