import type { CheckCommand, SettingsShown } from "../api/types.ts";
import { same } from "../ui/shown.ts";
import { joinCommand, splitCommand } from "../ui/words.ts";

/** A check as the owner types it. */
export interface Typed {
  id: number;
  name: string;
  line: string;
  loopback: boolean;
  /** The saved check that this began as. */
  from?: CheckCommand;
}
/** What the owner is writing, and the settings it was written for. */
export interface Draft {
  was: SettingsShown;
  name: string;
  base: string;
  checks: Typed[];
  /** What the last tap sent, so that it is known again once it is saved. */
  sent?: { settings: SettingsShown; checks: Typed[] };
}

export const commandOf = ({ name, line, loopback }: Omit<Typed, "id">): CheckCommand => ({ name: name.trim(), command: splitCommand(line), ...(loopback && { loopback }) });
/** The same command in the same surroundings, whatever it is called. */
export const runsAlike = (a: CheckCommand, b: CheckCommand) => same(a.command, b.command) && Boolean(a.loopback) === Boolean(b.loopback);
const isSame = (a: CheckCommand, b: CheckCommand) => a.name === b.name && runsAlike(a, b);
export const alike = (a: CheckCommand[], b: CheckCommand[]) => a.length === b.length && a.every((c, i) => isSame(c, b[i]!));
export const agree = (a: SettingsShown, b: SettingsShown) => a.name === b.name && a.base === b.base && alike(a.checks, b.checks);

export const typed = (from: CheckCommand, id: number): Typed => ({ id, name: from.name, line: joinCommand(from.command), loopback: from.loopback ?? false, from });
/** One that the owner adds. */
export const EMPTY = { name: "", line: "", loopback: false };
export const hasEmptyWord = ({ command }: CheckCommand) => command.some((word) => !word.trim());
/** Why these cannot be saved. */
export function wrongChecks(checks: CheckCommand[]): string | undefined {
  const names = checks.map((c) => c.name);
  return checks.some((c) => !c.name || !c.command.length) ? "Every check needs a name and a command. To take one away, remove it."
    : checks.some(hasEmptyWord) ? "No argument of a check can be empty."
    : names.some((name, i) => names.indexOf(name) !== i) ? "Every check needs a name of its own."
    : undefined;
}
export const isEmpty = ({ name, line }: Typed) => !name.trim() && !line.trim();
export const nextId = (checks: Typed[]) => Math.max(-1, ...checks.map((c) => c.id)) + 1;

export const typedOf = (saved: SettingsShown): Draft => ({ was: saved, name: saved.name, base: saved.base, checks: saved.checks.map(typed) });

const cellsOf = (row: string): string[] => {
  const cells = row.startsWith("|") ? row.replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.replaceAll("\\|", "|")) : row.split("\t");
  return cells.map((cell) => cell.trim().replace(/^(`+)(.+)\1$/, "$2").trim());
};

/**
 * The checks in a table that the owner pasted: Markdown, or what a browser copies from one. A row that is
 * not a name and a command stops all of it, because half a list looks like a whole one.
 */
export function pastedChecks(text: string): { rows: Pick<Typed, "name" | "line">[] } | { problem: string } {
  const rows: Pick<Typed, "name" | "line">[] = [];
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const cells = cellsOf(line.trim());
    if (cells.every((cell) => /^:?-+:?$/.test(cell))) continue;
    if (rows.length === 0 && cells.join("\t").toLowerCase() === "name\tcommand") continue;
    const [name, command] = cells;
    if (cells.length !== 2 || !name || !command) return { problem: `Line ${i + 1} is not a name and a command. Nothing was added.` };
    rows.push({ name, line: command });
  }
  return rows.length ? { rows } : { problem: "There is no check in this text." };
}

/** Those that are not there yet, as if the owner had typed them. So none of them may use a network. */
export function added(checks: Typed[], rows: Pick<Typed, "name" | "line">[]): Typed[] {
  const all = [...checks];
  for (const { name, line } of rows) {
    if (!all.some((c) => c.name.trim() === name && same(splitCommand(c.line), splitCommand(line)))) all.push({ id: nextId(all), name, line, loopback: false });
  }
  return all.slice(checks.length);
}

/** What a tap would save. A line that was added and never filled in counts for nothing. */
export const wantedOf = ({ name, base, checks }: Draft): SettingsShown => ({
  name: name.trim(), base: base.trim(), checks: checks.filter((c) => c.from || !isEmpty(c)).map(commandOf),
});

/** Nothing is left to keep. While a draft exists, the page does not load a newer version of itself. */
export const isUntouched = (draft: Draft, saved: SettingsShown): boolean => {
  const plain = ({ name, base, checks }: Draft) => [name, base, checks.map((c) => [c.name, c.line, c.loopback])];
  return !draft.sent && same(plain(draft), plain(typedOf(saved)));
};

/** Orchard refused what was sent, so nothing is on its way any more. */
export const unsent = ({ sent: _, ...draft }: Draft): Draft => draft;

/** Once the owner's own tap is saved, whatever they wrote since goes on from there. */
export function settled(draft: Draft, saved: SettingsShown): Draft {
  const { sent, ...rest } = draft;
  if (!sent || agree(draft.was, saved) || !agree(sent.settings, saved)) return draft;
  const began = new Map(sent.checks.filter((c) => c.from || !isEmpty(c)).map((c) => [c.id, commandOf(c)]));
  return {
    ...rest, was: saved, checks: draft.checks.map(({ from: _, ...check }) => {
      const from = began.get(check.id);
      return { ...check, ...(from && { from }) };
    }),
  };
}

/**
 * Brings a draft to settings that somebody else saved meanwhile. Only what the owner touched is
 * kept. All else is what is saved now, so nothing comes back that was taken away, least of all a
 * check's right to a network.
 */
export function broughtTo(draft: Draft, saved: SettingsShown): Draft {
  const { was } = draft;
  let id = nextId(draft.checks);
  const checks = saved.checks.flatMap((now): Typed[] => {
    const mine = draft.checks.find((c) => c.from?.name === now.name);
    if (!mine) return was.checks.some((c) => c.name === now.name) ? [] : [typed(now, id++)];
    const from = mine.from!;
    const fresh = typed(now, mine.id);
    return [{
      ...fresh,
      ...(mine.name.trim() !== from.name && { name: mine.name }),
      ...(!same(splitCommand(mine.line), from.command) && { line: mine.line }),
      ...(mine.loopback !== Boolean(from.loopback) && { loopback: mine.loopback }),
    }];
  });
  for (const { from, ...mine } of draft.checks) {
    if (from && saved.checks.some((c) => c.name === from.name)) continue;
    // Somebody removed it. What the owner made of it stays, without a right that they did not give.
    if (from && isSame(commandOf(mine), from)) continue;
    const own = { ...mine, loopback: mine.loopback && !from?.loopback };
    if (!saved.checks.some((c) => isSame(c, commandOf(own)))) checks.push(own);
  }
  return {
    was: saved, checks,
    name: draft.name.trim() === was.name ? saved.name : draft.name,
    base: draft.base.trim() === was.base ? saved.base : draft.base,
  };
}
