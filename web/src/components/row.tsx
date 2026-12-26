import type { ReactNode } from "react";
import { ChevronRight } from "./icons.tsx";

export const ROWS = "grid list-none grid-cols-[minmax(0,1fr)] divide-y divide-border border-y border-border";
const ROW = "flex min-h-11 w-full items-center gap-2.5 px-1.5 py-2 text-left font-sans text-base font-normal text-foreground no-underline hover:bg-hover focus-visible:-outline-offset-2 [&>svg]:size-4 [&>svg]:shrink-0";

/** One line that opens a page of its own. What stands at its end says so much that one need not open it. */
export const OpensRow = ({ icon, title, end, onOpen, id }: { icon: ReactNode; title: ReactNode; end?: ReactNode; onOpen: () => void; id?: string }) => (
  <button type="button" id={id} className={`${ROW} cursor-pointer`} onClick={onOpen}>
    {icon}
    <span className="min-w-0 flex-1 truncate">{title}</span>
    <span className="min-w-0 text-right text-sm wrap-anywhere text-muted-foreground">{end}</span>
    <ChevronRight className="text-muted-foreground" />
  </button>
);
