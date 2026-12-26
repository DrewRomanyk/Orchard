import { useState, type ReactNode } from "react";
import { ChevronRight } from "../components/icons.tsx";

/** One quiet line that opens. What is inside exists only while it is open. `at` stands at the right end of the line. */
export function Fold({ title, at, open: first = false, children }: {
  title: ReactNode; at?: ReactNode; open?: boolean; children: () => ReactNode;
}) {
  const [open, setOpen] = useState(first);
  return (
    <details open={first} onToggle={(event) => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
      <summary className="group/fold flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-sm text-sm text-muted-foreground hover:text-foreground touch:min-h-touch [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 shrink-0 transition-transform duration-100 [[open]>summary>&]:rotate-90" />
        <span className="flex min-w-0 flex-1 items-center gap-2">{title}</span>
        {at !== undefined && <span className="shrink-0">{at}</span>}
      </summary>
      {open && <div className="grid grid-cols-[minmax(0,1fr)] gap-2 pt-1 pb-2 pl-6">{children()}</div>}
    </details>
  );
}
