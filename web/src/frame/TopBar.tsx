import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { Button } from "../components/button.tsx";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "../components/dialog.tsx";
import { Menu, Search } from "../components/icons.tsx";
import { plain } from "../text/inert.ts";
import { OneLine } from "../text/Text.tsx";
import { landed } from "../ui/focus.ts";
import { ProjectLine } from "../ui/project.tsx";
import { BarEndPlace } from "./Bar.tsx";
import { Demo } from "./Demo.tsx";
import { NeedsNumber } from "./Glyph.tsx";
import { New } from "./New.tsx";
import type { Step } from "./where.ts";

/** The way to the page that one is on, above it. Of what lies above a page, the first name is the last one to be cut. Where the bar on top has only room for the page itself, `up` shows the rest of the way. While that still `comes`, its place is kept, or the page would jump under a finger. */
export function Where({ steps, up = false, comes = false }: { steps: Step[]; up?: boolean; comes?: boolean }) {
  const last = steps.at(-1);
  const shown = up ? steps.slice(0, -1) : steps;
  if (up && last?.above) return null;
  if (up && shown.length === 0) return comes ? <div data-way-comes="" className="-mb-3 min-h-8 touch:min-h-touch" /> : null;
  return (
    <nav aria-label="Where you are" className={cn("@container/bar flex items-center bg-background px-(--gutter) font-sans text-foreground [&_a]:-scroll-mt-20 [&_button]:-scroll-mt-20", up ? "-mb-3 text-sm" : "sticky top-0 z-6 h-(--bar) border-b border-border text-base")}>
      <ol className="flex min-w-0 list-none items-center gap-2">
        {shown.map((step, i) => (
          <li key={step.to} className={cn("flex min-w-0 items-center gap-2", step === last ? "shrink" : last?.above ? "max-w-[min(14rem,65%)] shrink-0" : "max-w-56 shrink-[2]")}>
            {i > 0 && <span aria-hidden="true" className="text-muted-foreground">/</span>}
            {step === last && !step.above ? <span aria-current="page" title={plain(step.name)} className="min-w-0 font-semibold"><Name of={step} /></span> : <Up step={step} />}
          </li>
        ))}
      </ol>
      {!up && <><Demo /><BarEndPlace /></>}
    </nav>
  );
}

const Up = ({ step, className, two = false }: { step: Step; className?: string | undefined; two?: boolean }) => <a href={step.to} className={cn("flex min-h-8 min-w-0 items-center text-muted-foreground no-underline hover:underline touch:min-h-touch", className)}><Name of={step} two={two} /></a>;

const Name = ({ of: { name, own, project }, two = false }: { of: Step; two?: boolean }) => (project ? <ProjectLine of={project} two={two} /> : own ? <span title={name} className="block truncate">{name}</span> : <OneLine text={name} />);

/** The pages with a bar of their own, and the forms for something new, whose names are long in large text. They need the room from their first moment, or something else would come under a finger. */
const FILLS = /^(tasks|projects|initiatives|threads)\/[^/]+$|\/(new|write|new-initiative)$/;

/** What a small screen has instead of the sidebar, which it opens as a drawer. */
export function TopBar({ place, steps, searching, needs, target, onSearch, children }: { place: string; steps: Step[]; searching: boolean; needs: number | undefined; target: string | undefined; onSearch: () => void; children: ReactNode }) {
  const here = steps.at(-1);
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
    <header data-frame="" className="@container/bar sticky top-0 z-6 col-span-2 flex h-(--bar) items-center gap-1 border-b border-border bg-background px-1.5 font-sans [&_a]:-scroll-mt-20 [&_button]:-scroll-mt-20 text-base text-foreground">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger render={<Button variant="ghost" size="icon" className="relative" aria-label={needs ? `Open the sidebar, needs you: ${needs}` : "Open the sidebar"} />}>
          <Menu />
          {needs ? <NeedsNumber n={needs} className="absolute top-0.5 right-0" /> : null}
        </DialogTrigger>
        <DialogContent
          showCloseButton={false}
          className="inset-y-0 left-0 block h-dvh max-h-none w-[min(19rem,86vw)] max-w-none translate-none gap-0 overflow-hidden rounded-none border-y-0 border-l-0 p-0 transition-[translate] data-starting-style:-translate-x-full data-starting-style:scale-100 data-starting-style:opacity-100 data-ending-style:-translate-x-full data-ending-style:scale-100 data-ending-style:opacity-100"
          // A page or the search takes the focus itself. Otherwise it goes back to the button.
          finalFocus={() => (left.current === "search" ? false : left.current ? landed() ?? true : true)}
          onClick={(event) => {
            // The page that is open already can be picked too.
            if ((event.target as Element).closest("a[href]")) leave();
          }}
        >
          <DialogTitle className="sr-only">Orchard</DialogTitle>
          {children}
        </DialogContent>
      </Dialog>
      {here?.above ? (
        <nav aria-label="Where you are" className="flex min-w-0 flex-1 items-center gap-1.5 px-1.5 text-sm">
          {/* Between the buttons there is room for one name, and that is the project's. If a font is wide, it takes a second line before it is cut. */}
          {steps.map((step, i) => <Fragment key={step.to}>{i > 0 && <span aria-hidden="true" className="text-muted-foreground @max-lg/bar:hidden">/</span>}<Up step={step} two className={i > 0 ? "@max-lg/bar:hidden" : steps.length > 1 ? "@lg/bar:max-w-[70%] @lg/bar:shrink-0" : undefined} /></Fragment>)}
        </nav>
      ) : <p title={here && plain(here.name)} className="min-w-0 flex-1 px-1.5 font-semibold">{here && (here.own ? <span className="line-clamp-2 leading-tight">{here.name}</span> : <Name of={here} />)}</p>}
      {/* Beside very large text there is no room for it here, so the drawer has it. */}
      <Demo className="max-[17rem]:hidden" />
      <BarEndPlace />
      {/* Both are in the sidebar too. */}
      {!FILLS.test(place) && <div className="flex gap-1"><Button variant="ghost" size="icon" aria-label="Search" aria-keyshortcuts="Meta+K Control+K" onClick={onSearch}><Search /></Button><New target={target} look="ghost" /></div>}
    </header>
  );
}
