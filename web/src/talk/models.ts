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
export type Knows = Partial<Pick<Run, "models" | "asks">>;

/**
 * The first model that answered, else the first that its tool named, else the one that the owner chose. The list has them in the
 * order in which they were named, and a tool also names the small ones that help it, such as Haiku beside Opus.
 */
export const modelOf = ({ models, asks }: Knows): string | undefined =>
  models?.find(({ answered }) => answered)?.name ?? models?.[0]?.name ?? (asks?.model || undefined);

/** What a short name such as "opus" stands for, if the tool's list says so. */
export const inFull = (name: string, list: OfferedModel[] | undefined): string =>
  modelName(list?.find((one) => one.name === name)?.standsFor ?? name);

/** The next run is asked for the same model as the last one, if the owner chose the same. That another one stepped in or helped does not count. */
export function nextAs(asks: Asks | undefined, last: Run | undefined): Knows {
  const models = last && same(asks ?? {}, last.asks ?? {}) ? last.models : undefined;
  const model = models?.find(({ answered }) => !answered) ?? models?.[0];
  return { ...(asks && { asks }), ...(model && { models: [model] }) };
}
