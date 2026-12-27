import type { Asks, Id, OfferedModel, Run } from "../api/types.ts";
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
  /** The agent that goes on keeps its model, whichever that is. */
  keeps?: true;
};

/** Whether it takes, or just took, what its tool says is the default. For an older run that can have been another one. */
export const takesDefault = ({ next, keeps, startedAt, endedAt }: Knows): boolean => (next === true && !keeps) || (startedAt !== undefined && endedAt === undefined);

/** The last model that answered, else the first that its tool named, else the one that the owner chose. They come in the order in which they were named, or answered last. */
export const modelOf = ({ models, asks }: Knows): string | undefined =>
  models?.findLast(({ answered }) => answered)?.name ?? models?.[0]?.name ?? (asks?.model || undefined);

/** What a short name such as "opus" stands for, if the tool's list says so. */
export const inFull = (name: string, list: OfferedModel[] | undefined): string =>
  modelName(list?.find((one) => one.name === name)?.standsFor ?? name);

/** What a tool takes if nobody asks for a model, if its list says so. */
export const defaultOf = (list: OfferedModel[] | undefined): string | undefined => {
  const usual = list?.find((one) => one.isDefault);
  return usual && modelName(usual.standsFor ?? usual.name);
};

/** What a run was asked for. That another model stepped in does not count. */
const askedOf = ({ models }: Knows) => models?.find(({ answered }) => !answered) ?? models?.[0];

/** The next run is asked for the same model as the last one, if the owner chose the same. That another one stepped in does not count. Without a choice the tool takes its default, and that can be another one by now. */
export function nextAs(asks: Asks | undefined, last: Run | undefined): Knows {
  const models = last && asks?.model !== undefined && same(asks ?? {}, last.asks ?? {}) ? last.models : undefined;
  const model = askedOf({ ...(models && { models }) });
  return { next: true, ...(asks && { asks }), ...(model && { models: [model] }) };
}

/** Whether the agent of `run` goes on if this is chosen. Another account or model gets a new one, another effort does not. */
export const isSameAgent = (run: Pick<Run, "accountId" | "asks">, accountId: Id | undefined, asks: Asks | undefined): boolean =>
  run.accountId === accountId && run.asks?.model === asks?.model;

/** The same for the agent of `run`, which goes on. It keeps the model that it had, also one that its tool took by itself. */
export function goesOnAs(asks: Asks | undefined, run: Run): Knows {
  const model = askedOf(run);
  return { next: true, ...(asks && { asks }), ...(model ? { models: [model] } : asks?.model === undefined && { keeps: true }) };
}
