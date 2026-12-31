import { Address, LinkOutside } from "./OpenLink.tsx";
import { cn } from "cn";
import type { Artifact, ContainsIt as Answer } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { versionSaid } from "../ui/kinds.ts";

// Merged is not live. Only a yes says that the work of the task is there, so the two others do not look like one.
const SAID: Record<Answer, { glyph: string; word: string; className: string }> = {
  yes: { glyph: "✓", word: "Yes", className: "text-done" },
  no: { glyph: "✕", word: "No", className: "text-foreground" },
  cannot_tell: { glyph: "?", word: "Cannot tell", className: "text-muted-foreground" },
};

/** Whether this artifact has what the task merged. */
export function ContainsIt({ of: { contains }, taskId }: { of: Pick<Artifact, "contains">; taskId: string }) {
  const mine = contains.filter((one) => one.taskId === taskId);
  return (
    <section aria-label="Does it contain this change?" className="grid grid-cols-[minmax(0,1fr)] border-b border-border px-4 py-2.5 last:border-b-0">
      <p className="text-sm font-semibold">Does it contain this change?</p>
      {mine.length === 0 ? <p className="py-1.5 text-sm text-muted-foreground">Nothing of this task is merged yet.</p> : (
        <ul className="grid list-none divide-y divide-border/60">
          {mine.map(({ version, is, says, link }) => {
            const { glyph, word, className } = SAID[is];
            return (
              <li key={version} className="grid gap-1 py-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <p className={cn("flex min-w-0 items-center gap-2 font-medium", className)}><span aria-hidden="true" className="w-3.5 shrink-0 text-center font-bold">{glyph}</span>{word}</p>
                  {link === undefined ? <code className="shrink-0 text-xs"><Inert text={versionSaid(version)!} /></code> : <span className="grid min-w-0"><Address url={link} /><LinkOutside url={link} className="link min-h-6 shrink-0 touch:min-h-touch" aria-label={`Open the change ${versionSaid(version)!} outside`}><code className="text-xs"><Inert text={versionSaid(version)!} /></code></LinkOutside></span>}
                </div>
                <p className="min-w-0 pl-5.5 text-muted-foreground wrap-anywhere"><Inert text={says} /></p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
