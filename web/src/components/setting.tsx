import { useState, type ReactNode } from "react";
import { Button } from "./button.tsx";

// Settings in a few groups. Each line says what is chosen now, and what one changes less often unfolds below it.

export const Group = ({ id, name, says, children }: { id: string; name: string; says?: ReactNode; children: ReactNode }) => (
  <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-3">
    <div>
      <h2 id={id} tabIndex={-1} className="text-lg font-semibold tracking-normal">{name}</h2>
      {says && <p className="text-sm text-muted-foreground">{says}</p>}
    </div>
    <div className="grid grid-cols-[minmax(0,1fr)] divide-y divide-border border-y border-border">{children}</div>
  </section>
);

/** `end` is what changes it, or what unfolds more of it in `children`. One that is only a `field` is no area of its own. */
export const Setting = ({ id, name, says, end, field = false, children }: { id: string; name: ReactNode; says?: ReactNode; end?: ReactNode; field?: boolean; children?: ReactNode }) => (
  <section aria-labelledby={field ? undefined : id} className="grid grid-cols-[minmax(0,1fr)] gap-3 py-2.5">
    <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2">
      <div className="min-w-0 flex-[1_1_14rem]">
        <h3 id={id} tabIndex={-1} className="text-base font-semibold tracking-normal">{name}</h3>
        {says && <p className="text-sm wrap-anywhere text-muted-foreground">{says}</p>}
      </div>
      {end}
    </div>
    {children}
  </section>
);

/** Is open while something in it is `written` and not saved, so nobody loses sight of that. */
export function Fold({ written = false, also, called, children, ...of }: Omit<Parameters<typeof Setting>[0], "children" | "end"> & { written?: boolean; also?: ReactNode; called: string; children: () => ReactNode }) {
  const [open, unfold] = useState(false);
  // It stays so, also once the words are what they were.
  if (written && !open) unfold(true);
  return (
    <Setting {...of} end={
      <div className="flex items-center gap-1">
        {!written && <Button variant="outline" size="sm" className="touch:min-h-touch" aria-expanded={open} aria-label={`${open ? "Close" : "Change"} ${called}`} onClick={() => unfold(!open)}>{open ? "Close" : "Change"}</Button>}
        {also}
      </div>
    }>
      {open && <div className="grid grid-cols-[minmax(0,1fr)] gap-3 pb-2">{children()}</div>}
    </Setting>
  );
}
