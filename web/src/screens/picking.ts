import type { Account, Agent, Asks, Favorite, LeftOf, Models, OfferedModel, WhatIsLeft } from "../api/types.ts";
import { defaultOf, exactName, isGone, listed, modelName, realName } from "../talk/models.ts";
import { lowest, stillLeft } from "./whatIsLeft.ts";

// What stands in the one place to choose a model. The tools say all of it, and nothing here is made up.

/** One line: a model of an account, or that its tool chooses one itself. */
export interface Row {
  id: string;
  account: Account;
  says: string;
  /** What a tap asks the tool for. Absent if it chooses itself. */
  model?: string;
  /** The name under which the owner marks it. The one of the list, so that the mark stays when that stands for a newer one. */
  mark?: string;
  /** Without it nobody knows them. */
  efforts?: string[];
  /** The one that a tap asks for, where the line names it too. Null leaves it to the tool. Absent if the line is any effort of its model. */
  effort?: string | null;
  /** The tool takes it if nobody asks for one. */
  usual?: true;
  /** Why it cannot be taken now, in a few words. */
  off?: string;
}

const row = (account: Account, name: string, more: Omit<Row, "id" | "account">): Row => ({ id: `${account.id} ${name}`, account, ...more });

const offeredRow = (account: Account, one: OfferedModel, among: OfferedModel[]): Row => row(account, one.name, {
  says: realName(one, among), model: exactName(one, among), mark: one.name, ...(one.efforts && { efforts: one.efforts }), ...(one.isDefault && { usual: true }),
});

/** That the tool chooses. Not there if it says which one it takes: then that one stands in the list by its name. */
const byItself = (account: Account): Row => row(account, "", { says: account.kind === "stand_in" ? account.name : `${account.name} chooses the model`, ...(account.kind === "stand_in" && { efforts: [] }) });

/** All lines of an account. `offered` is absent if its tool did not answer. */
export function rowsOf(account: Account, offered: Models | undefined): Row[] {
  const models = offered?.models ?? [];
  return [...(defaultOf(models) ? [] : [byItself(account)]), ...models.map((one) => offeredRow(account, one, models))];
}

/** A line for a mark of the owner. A model that is gone keeps its line, so that the owner sees it and can take the mark away. */
export function favoriteRow({ model }: Favorite, account: Account, offered: Models | undefined, asking: boolean): Row {
  const one = listed(model, offered?.models);
  if (one) return offeredRow(account, one, offered!.models);
  const off = asking ? "Asking…" : isGone(model, offered) ? "Not listed now" : undefined;
  // Without a list the tool decides, as with a name that the owner writes.
  return row(account, model, { says: modelName(model), model, mark: model, ...(off !== undefined && { off }) });
}

/** Whether this line is what is chosen, with its effort if it names one. Without a model that is the one that the tool takes by itself. */
export function isChosen({ account, model, mark, usual, effort }: Row, chosen: Agent | undefined): boolean {
  if (chosen?.accountId !== account.id || effort !== undefined && effort !== (chosen.asks?.effort ?? null)) return false;
  const asked = chosen.asks?.model;
  return asked === undefined ? model === undefined || usual === true : asked === model || asked === mark;
}

/** Every tool has these. */
const USUAL = ["low", "medium", "high"];

/** The efforts that can be asked for, and whether that is what the tool said. */
export function effortsFor(asks: Asks, offered: Models | undefined): { efforts: string[]; sure: boolean } {
  const models = offered?.models ?? [];
  const one = asks.model === undefined ? defaultOf(models) : listed(asks.model, models);
  if (one) return { efforts: one.efforts ?? USUAL, sure: one.efforts !== undefined };
  // It can be any of its models then, and where some are left out, also one that nobody knows.
  const all = asks.model !== undefined ? [] : [...new Set(models.flatMap((model) => model.efforts ?? []))];
  return { efforts: all.length ? all : USUAL, sure: all.length > 0 };
}

/** Whether the tool still has this model with this effort, as far as its list says. */
export function isListed(asks: Asks, offered: Models | undefined): boolean {
  const { efforts, sure } = effortsFor(asks, offered);
  return !isGone(asks.model, offered) && (asks.effort === undefined || !sure || efforts.includes(asks.effort));
}

/** What to ask for after a tap on a line. The effort goes along only if that model has it. */
export function taken({ account, model, efforts }: Row, before: Asks | undefined): Agent {
  const effort = before?.effort !== undefined && efforts?.includes(before.effort) ? before.effort : undefined;
  const asks = { ...(model !== undefined && { model }), ...(effort !== undefined && { effort }) };
  return { accountId: account.id, ...(Object.keys(asks).length && { asks }) };
}

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const parts = (text: string) => fold(text).split(/[^\p{L}\p{N}.]+/u).filter(Boolean);

/** How many letters are wrong, missing, too many or swapped. Counting ends above `most`. */
function mistakes(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let [older, last] = [[] as number[], Array.from({ length: b.length + 1 }, (_, i) => i)];
  for (let i = 1; i <= a.length; i++) {
    const now = [i];
    for (let j = 1; j <= b.length; j++) {
      const other = a[i - 1] === b[j - 1] ? 0 : 1;
      now[j] = Math.min(last[j]! + 1, now[j - 1]! + 1, last[j - 1]! + other, i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? older[j - 2]! + 1 : Infinity);
    }
    [older, last] = [last, now];
  }
  return last[b.length]!;
}

/** A version is another model and no mistake in writing, so numbers have to be right. */
const forgiven = (word: string) => (/\d/.test(word) || word.length < 3 ? 0 : word.length < 7 ? 1 : 2);

/** How well this fits what the owner wrote: 0 as written, 1 with a small mistake. Undefined does not fit. */
export function fits(query: string, text: string): 0 | 1 | undefined {
  const all = parts(text), joined = all.join("");
  let worst: 0 | 1 = 0;
  for (const word of parts(query)) {
    if (joined.includes(word) || all.some((part) => part.includes(word))) continue;
    const most = forgiven(word);
    // Whoever still writes has only the beginning of a word.
    const near = most > 0 && all.some((part) => [0, -1, 1].some((more) => mistakes(word, part.slice(0, word.length + more), most) <= most));
    if (!near) return undefined;
    worst = 1;
  }
  return worst;
}

/** The lines for what the owner wrote. Those with a mistake only if nothing fits as it is written. */
export function search(query: string, rows: Row[]): Row[] {
  const found = rows.flatMap((one) => {
    const how = fits(query, `${one.says} ${one.account.name} ${one.mark ?? ""} ${one.model ?? ""}`);
    return how === undefined ? [] : [{ one, how }];
  });
  const best = Math.min(...found.map(({ how }) => how));
  return found.filter(({ how }) => how === best).map(({ one }) => one);
}

/** What a tool takes as the name of a model. The Host has the same rule. */
export const isModelName = (name: string): boolean => /^(?!-)[!-~]{1,200}$/.test(name);

/** What is left for one line, as far as the tool says it. */
export type Share =
  | { is: "free" | "by_use" | "asking" | "unknown" }
  | { is: "left"; left: number; fraction?: true; of?: string }
  | { is: "used_up"; until?: string; probably?: true };

/** Whether a group of models that shares a limit has this one, by its name. A tool does not say more. */
const shares = (of: string, { says, mark, model }: Row) => parts(of).filter((word) => word !== "models" && word !== "model").every((word) => parts(`${says} ${mark ?? ""} ${model ?? ""}`).includes(word));

/** Never a number that the tool did not say. */
export function shareOf(one: Row, left: WhatIsLeft | undefined, refused: boolean, now: number | undefined): Share {
  const { account } = one;
  if (account.billed === "nobody") return { is: "free" };
  if (account.limit) return { is: "used_up", until: account.limit.until, ...(account.limit.guessed && { probably: true }) };
  if (account.billed === "by_use") return { is: "by_use" };
  if (account.billed === "unknown") return { is: "unknown" };
  if (!account.available) return { is: "unknown" };
  if (!left) return refused ? { is: "unknown" } : { is: "asking" };
  const all = left.readAt === undefined ? [] : stillLeft(left, now ?? Date.parse(left.readAt));
  const mine = all.filter(({ of }) => of === undefined || shares(of, one));
  const least = (of: LeftOf[]) => lowest(of.map(({ of: _, ...rest }) => rest))[0];
  const known = least(mine);
  // Only groups that nobody can place: the line says whose number it is.
  const other = known ? undefined : lowest(all).sort((a, b) => a.left - b.left)[0];
  const says = known ?? other;
  if (!says) return { is: left.reading ? "asking" : "unknown" };
  if ((says.usedUp ?? says.left === 0) && !other) return { is: "used_up", ...(says.resets !== undefined && { until: says.resets }) };
  return { is: "left", left: says.left, ...(says.left === 0 && says.usedUp === false && { fraction: true }), ...(other?.of !== undefined && { of: other.of }) };
}
