import type { Agent, ProposalLine } from "../api/types.ts";
import type { Switched } from "../ui/optional.ts";

// What the owner does with single tasks that the Lead suggests, before the one tap on what is left.

/** What the owner chose in a list, until they decide about it. It is kept as the draft `chosenIn`. */
export interface Chosen { steps?: Record<string, Record<string, Agent | null>>; agents?: Record<string, Agent | null>; left?: string[]; switched?: Record<string, Switched> }
export const chosenIn = (list: number) => `list ${list}`;

/**
 * What the tap leaves out, by its key. `because` names another one that is left out and that this one waits for: without
 * it this one could start too early, so it goes too. The Host refuses any other tap.
 */
export function leftOut(lines: Pick<ProposalLine, "key" | "waits">[], chosen: string[]): Map<string, { because?: string }> {
  const out = new Map<string, { because?: string }>(lines.filter(({ key }) => chosen.includes(key)).map(({ key }) => [key, {}]));
  // What is added on the way is walked through too.
  for (const [gone] of out) for (const { key, waits } of lines) if (!out.has(key) && waits.some(({ onNew }) => onNew === gone)) out.set(key, { because: gone });
  return out;
}

const BEGINS = /(^|\n\n)About “[^\n]*” in your list of new tasks: $/;

/** The words in front of the owner's, so that the Lead knows which task they are about. Nothing that the owner wrote goes away. */
export function askingAbout(written: string, title: string): string {
  const own = written.replace(BEGINS, "").trimEnd();
  return `${own && `${own}\n\n`}About “${title}” in your list of new tasks: `;
}
