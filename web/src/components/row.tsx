import type { ReactNode } from "react";
import { ChevronRight } from "./icons.tsx";

export const ROWS = "grid list-none grid-cols-[minmax(0,1fr)] divide-y divide-border border-y border-border";
export const ROW = "flex min-h-11 w-full items-center gap-2.5 px-1.5 py-2 text-left font-sans text-base font-normal text-foreground no-underline hover:bg-hover focus-visible:-outline-offset-2 [&>svg]:size-4 [&>svg]:shrink-0";

/** What stands in one line that opens something. What is at its end says so much that one need not open it. */
export const Opens = ({ icon, title, end }: { icon: ReactNode; title: ReactNode; end?: ReactNode }) => (
  <>
    {icon}
    <span className="min-w-0 flex-1 truncate">{title}</span>
    <span className="min-w-0 text-right text-sm wrap-anywhere text-muted-foreground">{end}</span>
    <ChevronRight className="text-muted-foreground" />
  </>
);

/** A title with a whole sentence beside it, which goes below it where both have no room. */
export const Says = ({ title, end }: { title: ReactNode; end: ReactNode }) => (
  <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5">
    <span className="min-w-0 flex-[1_1_12rem] wrap-anywhere">{title}</span>
    <span className="min-w-0 text-sm font-normal wrap-anywhere text-muted-foreground">{end}</span>
  </span>
);
