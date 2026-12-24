/** The words under a template's heading "Outcome", or nothing if it has no such section. */
export const hintOf = (template: string) => /^## Outcome[ \t]*\n([\s\S]*?)(?=^#{1,2}[ \t]|(?![\s\S]))/m.exec(template)?.[1]?.trim();

/** Where the section holds exactly these words, from the line below its heading to the next heading. The words may have lines that look like headings. */
function sectionOf(design: string, words: string): [from: number, to: number] | undefined {
  const heading = /^## Outcome[ \t]*\n/m.exec(design);
  if (!heading) return undefined;
  const from = heading.index + heading[0].length;
  const start = words ? design.length - design.slice(from).trimStart().length : from;
  if (!design.startsWith(words, start)) return undefined;
  const after = design.slice(start + words.length);
  const gap = after.length - after.trimStart().length;
  const next = after.slice(gap);
  const ends = !next || (/^#{1,2}[ \t]/.test(next) && (!words || after.slice(0, gap).includes("\n")));
  return ends ? [from, start + words.length + gap] : undefined;
}

/** Whether the section still holds what the field says, or the hint while that is empty. */
export const holdsOutcome = (design: string, outcome: string, hint: string) => sectionOf(design, outcome.trim() || hint) !== undefined;

/** The design with the outcome `now` in the place of `was`. If the section holds anything else, it stays as it is. */
export function withOutcome(design: string, was: string, now: string, hint: string | undefined): string {
  const at = hint === undefined ? undefined : sectionOf(design, was.trim() || hint);
  if (!at) return design;
  const words = now.trim() || hint!;
  const rest = design.slice(at[1]);
  return `${design.slice(0, at[0])}${words && `\n${words}\n`}${rest && "\n"}${rest}`;
}
