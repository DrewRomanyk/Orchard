import type { Asks, OfferedModel, Run } from "../api/types.ts";
import { same } from "../ui/shown.ts";

const big = (words: string) => words.split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");

/** What people call a model: "Opus 5.6" for "claude-opus-5-6". A name that it does not know stays as it is. */
export function modelName(id: string): string {
  const [, name = id, long] = /^(.*?)(\[1m\])?$/.exec(id) ?? [];
  const more = long ? " (1M)" : "";
  const claude = /^(?:claude-)?(opus|sonnet|haiku|fable)(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?:-(?:\d{8}|latest))?$/.exec(name);
  if (claude) return `${big(claude[1]!)}${claude[2] ? ` ${claude.slice(2, 4).filter(Boolean).join(".")}` : ""}${more}`;
  // Until version 3.7 the number came first.
  const older = /^claude-(\d)(?:-(\d))?-(opus|sonnet|haiku)(?:-(?:\d{8}|latest))?$/.exec(name);
  if (older) return `${big(older[3]!)} ${older.slice(1, 3).filter(Boolean).join(".")}${more}`;
  const other = /^(gpt|gemini)-(\d+(?:\.\d+)?o?)((?:-[a-z]+)*)$/.exec(name);
  if (other) return `${other[1] === "gpt" ? "GPT-" : "Gemini "}${other[2]}${other[3] ? ` ${big(other[3].slice(1))}` : ""}${more}`;
  return id;
}

/** What is known of the model of a run, or of one that is still to come. */
export type Knows = Partial<Pick<Run, "models" | "asks" | "startedAt" | "endedAt">> & {
  /** It did not start yet. */
  next?: true;
};

/** Whether it takes, or just took, what its tool says is the default. For an older run that can have been another one. */
export const takesDefault = ({ next, startedAt, endedAt }: Knows): boolean => next === true || (startedAt !== undefined && endedAt === undefined);

/**
 * The first model that answered, else the first that its tool named, else the one that the owner chose. The list has them in the
 * order in which they were named, and a tool also names the small ones that help it, such as Haiku beside Opus.
 */
export const modelOf = ({ models, asks }: Knows): string | undefined =>
  models?.find(({ answered }) => answered)?.name ?? models?.[0]?.name ?? (asks?.model || undefined);

/** A name such as "opus", which means another model once there is a newer one. */
export const isShort = (name: string): boolean => /^[a-z]+(\[1m\])?$/.test(name);

/** The one of a tool's list that this name means. The short name counts first, because it is the one of the list. */
export const listed = (name: string | undefined, list: OfferedModel[] | undefined): OfferedModel | undefined =>
  (name === undefined ? undefined : list?.find((one) => one.name === name) ?? list?.find((one) => one.standsFor === name));

const plainly = ({ name, title, standsFor }: OfferedModel): string => {
  const full = standsFor ?? name, says = modelName(full);
  return says === full ? title ?? full : says;
};

/** The real name of a model of a list, such as "Opus 5.6" where the tool lists "opus". Two that are called the same have the tool's own name too. */
export const realName = (one: OfferedModel, among: OfferedModel[]): string =>
  (among.some((other) => other !== one && plainly(other) === plainly(one)) ? `${plainly(one)} (${one.name})` : plainly(one));

/** What to ask for, so that this very model starts: a short name can stand for a newer one by then. */
export const exactName = ({ name, standsFor }: OfferedModel, among: OfferedModel[]): string =>
  (standsFor === undefined || among.some((other) => other.name !== name && (other.standsFor === standsFor || other.name === standsFor)) ? name : standsFor);

/** What a short name such as "opus" stands for, if the tool's list says so. */
export function inFull(name: string, list: OfferedModel[] | undefined): string {
  const one = listed(name, list);
  return one ? realName(one, list!) : modelName(name);
}

/** What a tool takes if nobody asks for a model, if its list says so. */
export const defaultOf = (list: OfferedModel[] | undefined): OfferedModel | undefined => list?.find((one) => one.isDefault);

/** The next run is asked for the same model as the last one, if the owner chose the same. That another one stepped in or helped does not count. Without a choice the tool takes its default, and that can be another one by now. */
export function nextAs(asks: Asks | undefined, last: Run | undefined): Knows {
  const models = last && asks?.model !== undefined && same(asks, last.asks ?? {}) ? last.models : undefined;
  const model = models?.find(({ answered }) => !answered) ?? models?.[0];
  return { next: true, ...(asks && { asks }), ...(model && { models: [model] }) };
}
