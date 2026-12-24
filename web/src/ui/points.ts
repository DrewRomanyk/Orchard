import type { Point, PointRead, Word } from "../api/types.ts";

// Which points outside Orchard a task has, who said what about them, and what a word of the owner sets. The same rules
// as in crates/core/src/point.rs, held to contracts/waits/cases.json. The Host decides; the page has to show this first.

export type Outside = Extract<Point, "merged" | "flag_some" | "flag_everyone">;
export type Said = Pick<Word, "number" | "by" | "name" | "point" | "reached" | "resultId" | "flag">;
export interface About { resultId: string; flag: string | undefined }

/** In the order in which a task reaches them. */
export const outside = (flag: string | undefined): Outside[] => (flag === undefined ? ["merged"] : ["merged", "flag_some", "flag_everyone"]);

/** All owners speak with one voice. */
const same = (one: Said, other: Said) => one.by === other.by && (one.by === "owner" || one.name === other.name);

/** The newest word of each source about `point`, for the result and the flag of now. */
export function heard<W extends Said>(words: W[], { resultId, flag }: About, point: Outside): W[] {
  const about = words.filter((w) => w.point === point && w.resultId === resultId && (point === "merged" || w.flag === flag));
  return about.filter((w) => !about.some((other) => same(w, other) && other.number > w.number));
}

/** Each no that holds. One does, unless the owner said yes after it. */
export function noes<W extends Said>(words: W[], about: About, point: Outside): W[] {
  const all = heard(words, about, point);
  const yes = all.find((w) => w.by === "owner" && w.reached);
  return all.filter((w) => !w.reached && (!yes || w.number >= yes.number));
}

/** What everything that was said about `point` alone adds up to. A yes counts only while its source can be read, and a no always. */
export const counts = (words: (Said & Pick<Word, "fresh">)[], about: About, point: Outside): Extract<PointRead, "reached" | "not_yet" | "unknown"> =>
  (noes(words, about, point).length ? "not_yet" : heard(words, about, point).some((w) => w.reached && w.fresh) ? "reached" : "unknown");

/** A merge that was there stays there while nobody can read it, so only a no undoes it. */
export const stands = (words: Said[], about: About, point: Outside): boolean =>
  noes(words, about, point).length === 0 && heard(words, about, point).some((w) => w.reached);

/** What one tap says: a yes also to every point before it, and a no also to every later one. */
export function ownerSays<W extends Said>(words: W[], about: About, point: Outside, reached: boolean): { sets: Outside[]; overrules: W[] } {
  const all = outside(about.flag);
  const at = all.indexOf(point);
  const sets = reached ? all.slice(0, at + 1) : all.slice(at);
  return { sets, overrules: reached ? sets.flatMap((one) => noes(words, about, one)) : [] };
}
