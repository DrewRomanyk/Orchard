/** What everything that opens above the page has in common, so that all of it moves and looks alike. */
export const popup =
  "origin-(--transform-origin) rounded-lg border border-border bg-popover font-sans text-base text-foreground shadow-pop transition-[scale,opacity] duration-100 data-starting-style:scale-97 data-starting-style:opacity-0 data-ending-style:scale-97 data-ending-style:opacity-0 data-instant:transition-none";

/** A row in a menu or a list. The frame shows which one is on: the color behind it is too faint for that alone, and gone with forced colors. */
export const row =
  "relative flex min-h-7.5 cursor-default items-center gap-2 rounded-sm px-2 py-1 outline-none select-none data-highlighted:bg-accent data-highlighted:outline-2 data-highlighted:-outline-offset-2 data-highlighted:outline-ring data-highlighted:outline-solid data-disabled:text-muted-foreground data-disabled:opacity-60 touch:min-h-touch [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0";

export const heading = "px-2 pt-2 pb-1 text-xs font-semibold text-muted-foreground";
export const line = "-mx-1 my-1 h-px bg-border";
