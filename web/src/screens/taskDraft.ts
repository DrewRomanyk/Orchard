/** The design has the outcome as its first section. As long as nobody wrote anything else there, it follows the field. */
export function withOutcome(design: string, was: string, now: string, template: string): string {
  const first = (text: string) => /^## Outcome[ \t]*\n([\s\S]*?)(?=^#{1,2}[ \t]|(?![\s\S]))/m.exec(text);
  const [hint, at] = [first(template)?.[1]?.trim(), first(design)];
  if (hint === undefined || !at || at[1]!.trim() !== (was.trim() || hint)) return design;
  const end = at.index + at[0].length;
  return `${design.slice(0, end - at[1]!.length)}\n${now.trim() || hint}\n${end < design.length ? "\n" : ""}${design.slice(end)}`;
}
