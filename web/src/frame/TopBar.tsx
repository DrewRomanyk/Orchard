import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, buttonVariants } from "../components/button.tsx";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "../components/dialog.tsx";
import { Menu, Plus, Search } from "../components/icons.tsx";
import { href, NEEDS_YOU } from "../ui/route.ts";
import { Logo } from "./Glyph.tsx";

/** What a small screen has instead of the sidebar, which it opens as a drawer. */
export function TopBar({ place, searching, needs, target, onSearch, children }: { place: string; searching: boolean; needs: number | undefined; target: string | undefined; onSearch: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const left = useRef<"page" | "search">(undefined);
  useEffect(() => { if (open) left.current = undefined; }, [open]);
  const leave = (to: "page" | "search" = "page") => {
    left.current = to;
    setOpen(false);
  };
  // Whatever leads to another page closes it, also the phone's own Back.
  useEffect(() => leave(), [place]);
  useEffect(() => { if (searching) leave("search"); }, [searching]);
  return (
    <header data-frame="" className="sticky top-0 z-6 col-span-2 flex h-(--bar) items-center gap-1 border-b border-border bg-background px-1.5 font-sans text-base text-foreground">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger render={<Button variant="ghost" size="icon" className="relative" aria-label={needs ? `Open the sidebar, needs you: ${needs}` : "Open the sidebar"} />}>
          <Menu />
          {needs ? <span className="absolute top-0.5 right-0 min-w-4.5 rounded-full bg-count px-1 text-center text-xs leading-4.5 font-bold text-count-foreground">{needs}</span> : null}
        </DialogTrigger>
        <DialogContent
          showCloseButton={false}
          className="inset-y-0 left-0 block h-dvh max-h-none w-[min(20rem,88vw)] max-w-none translate-none gap-0 overflow-hidden rounded-none border-y-0 border-l-0 p-0 transition-[translate] data-starting-style:-translate-x-full data-starting-style:scale-100 data-starting-style:opacity-100 data-ending-style:-translate-x-full data-ending-style:scale-100 data-ending-style:opacity-100"
          // A page or the search takes the focus itself. Otherwise it goes back to the button.
          finalFocus={() => (left.current === "search" ? false : left.current ? document.querySelector<HTMLElement>("#main h1") ?? true : true)}
          onClick={(event) => {
            // The page that is open already can be picked too.
            if ((event.target as Element).closest("a[href]")) leave();
          }}
        >
          <DialogTitle className="sr-only">Orchard</DialogTitle>
          {children}
        </DialogContent>
      </Dialog>
      {/* With large text on a small phone there is only room for the sign. */}
      <div className="@container min-w-0 flex-1">
        <a href={NEEDS_YOU} className="flex min-h-touch w-fit items-center gap-2 px-1.5 font-bold tracking-tight text-foreground no-underline"><Logo /><span className="sr-only @[7rem]:not-sr-only">Orchard</span></a>
      </div>
      <Button variant="ghost" size="icon" aria-label="Search" aria-keyshortcuts="Meta+K Control+K" onClick={onSearch}><Search /></Button>
      {target !== undefined && <a href={href(["projects", target, "new"])} aria-label="New task" className={buttonVariants({ variant: "ghost", size: "icon" })}><Plus /></a>}
    </header>
  );
}
