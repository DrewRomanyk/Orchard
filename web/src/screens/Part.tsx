import type { ReactNode } from "react";
import { staysThere } from "../ui/focus.ts";
import { Summary } from "../ui/parts.tsx";
import { focusOn } from "../ui/use.ts";

/** Goes to a part, or to something in it, and puts that at the top of the window. The first one that is there counts. */
export function leadTo(...ids: string[]): void {
  show(ids);
  focusOn(ids);
}

/** The same for an address that leads there by itself. Whoever writes beside the page goes on writing. */
export function arriveAt(...ids: string[]): void {
  show(ids);
  if (!staysThere()) focusOn(ids);
}

function show(ids: string[]): void {
  const to = ids.map((id) => document.getElementById(id)).find((one) => one?.checkVisibility());
  (to?.closest("section") ?? to)?.scrollIntoView({ block: "start" });
}

/** One part of a task on its page. Its heading says how the part stands, so that nobody has to read it for that. */
export function Part({ id, title, says, folds, children }: {
  id: string; title: string; says?: ReactNode;
  /** Absent for a part that always stands open. */
  folds?: { open: boolean; set: (open: boolean) => void };
  children: ReactNode;
}) {
  const head = (
    <span className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4">
      <h2 id={id} tabIndex={-1} className="text-title font-semibold">{title}</h2>
      {says && <span className="text-sm font-normal text-muted-foreground">{says}</span>}
    </span>
  );
  const inside = "grid grid-cols-[minmax(0,1fr)] gap-5 pt-3";
  return (
    <section aria-labelledby={id} className="scroll-mt-16 rounded-lg border border-border px-4 py-2.5 font-sans text-base sm:px-4.5">
      {folds ? (
        <details open={folds.open} onToggle={(event) => { if (event.target === event.currentTarget) folds.set(event.currentTarget.open); }}>
          <Summary className="[&>span]:flex-1">{head}</Summary>
          {folds.open && <div className={inside}>{children}</div>}
        </details>
      ) : <><div className="flex min-h-8 items-center *:flex-1 touch:min-h-touch">{head}</div><div className={inside}>{children}</div></>}
    </section>
  );
}
