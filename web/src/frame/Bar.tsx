import { createContext, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button, buttonVariants } from "../components/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { ChevronDown } from "../components/icons.tsx";
import { goes } from "../ui/moved.ts";
import { cn } from "cn";

// Two places of the frame that a page fills: the end of the bar on top, and the bar at the bottom that holds what the owner decides.
// A panel beside the page has a bar at the bottom of its own.

const END = "bar-end";
const Dock = createContext("dock");

/** Whatever is decided in here, beside a page, is decided at the bottom of this. */
export const DockBeside = ({ children }: { children: ReactNode }) => <Dock value="dock-beside">{children}</Dock>;

/** Beside the page stands something else than what the owner decides on, such as older changes: the way back to that. */
export interface Covers { back: string; leave: () => void }
export const Covered = createContext<Covers | undefined>(undefined);

/** Where the page puts what belongs to it into the bar on top. */
export const BarEndPlace = () => <div id={END} className="ml-auto flex shrink-0 items-center gap-1 @sm/bar:pl-2 empty:hidden" />;

/**
 * Stays at the bottom of the window while there is something to decide. It is the last thing of a page, also for a keyboard.
 * Whatever else keeps to the bottom of the window stands above it: `--dock` is how high it is now.
 */
export function DockPlace({ className }: { className?: string }) {
  const own = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const [dock, page] = [own.current!, own.current!.parentElement!];
    const size = new ResizeObserver(() => page.style.setProperty("--dock", `${dock.offsetHeight}px`));
    size.observe(dock);
    return () => size.disconnect();
  }, []);
  return <div ref={own} id={useContext(Dock)} className={cn("sticky bottom-0 z-5 mt-auto border-t border-border bg-background px-(--gutter) py-2.75 font-sans text-base empty:hidden", className)} />;
}

const never = () => () => {};
/** The place is there once the frame is drawn, which can be right after the page. */
function usePlaceOf(id: string): Element | null {
  const [now, watch] = [() => document.getElementById(id), (told: () => void) => {
    if (document.getElementById(id)) return never();
    const look = new MutationObserver(() => { if (document.getElementById(id)) { look.disconnect(); told(); } });
    look.observe(document.body, { childList: true, subtree: true });
    return () => look.disconnect();
  }];
  return useSyncExternalStore(watch, now, () => null);
}

function Into({ id, children }: { id: string; children: ReactNode }) {
  const place = usePlaceOf(id);
  return place && createPortal(children, place);
}

export const BarEnd = ({ children }: { children: ReactNode }) => <Into id={END}>{children}</Into>;

/**
 * Why a button is off stands beside it, so that the bar keeps its height. News of what changed takes a line of its own above.
 * On a phone each notice does, over the whole width. No button may move for it, or the next tap meets another one:
 * what a refused tap says is short, so that it has room beside the button also where letters are wide.
 */
const ACTS = "**:[.act]:flex **:[.act]:flex-row-reverse **:[.act]:flex-wrap **:[.act]:items-center **:[.act]:gap-x-3 [&_.act>:is(.changed,.trouble)]:basis-full @max-xl:*:[.act]:contents @max-xl:[&_[data-ways]>.act]:flex-auto @max-xl:[&_[data-ways]>.act]:flex-wrap-reverse @max-xl:[&_.act>button]:min-h-11 @max-xl:[&_.act>button]:flex-auto @max-xl:[&_.act>:is(.hint,.changed,.trouble)]:order-1 @max-xl:[&_.act>.hint]:w-0 @max-xl:[&_.act>.hint]:min-w-full @max-xl:[&_.act>.hint]:text-center";

/**
 * What the owner decides here, with what comes next at its left. The filled button stands last, and on a phone on top.
 * `about` names the exact version, because the page above it can be scrolled to another one.
 * A finger that rests on it would select it, and iOS lays that over the buttons.
 * `above` has what belongs to the decision, such as a field. While the owner looks at something else than it rests on, there
 * is only the way back.
 */
export function Decide({ about, next, showNext, above, children }: { showNext?: boolean; about?: ReactNode; next?: ReactNode; above?: ReactNode; children?: ReactNode }) {
  const covered = useContext(Covered);
  // The next decision takes its place, with other buttons.
  useLayoutEffect(() => goes, []);
  return (
    <Into id={useContext(Dock)}>
      <div className="mx-auto grid max-w-216 grid-cols-[minmax(0,1fr)] gap-3" data-slot="decide">
        {!covered && above}
        <div className={`flex items-center justify-end gap-2 empty:hidden @max-3xl:flex-wrap-reverse @max-xl:items-start @max-xl:*:min-h-11 @max-xl:*:[a]:flex-auto @max-xl:*:[button]:flex-auto ${ACTS}`}>
          {(next || !covered && about) && (
            <div className="grid min-w-40 flex-1 grid-cols-[minmax(0,1fr)] self-center text-sm touch:select-none @max-3xl:order-last @max-3xl:min-h-0! @max-3xl:basis-full @max-3xl:empty:hidden">
              {!covered && about && <p className="flex min-w-0 gap-1 whitespace-nowrap @max-3xl:justify-center [&>:first-child]:truncate">{about}</p>}
              {next && <p className={showNext && !covered ? "text-muted-foreground @max-3xl:text-center" : "text-muted-foreground @max-3xl:hidden"}>{next}</p>}
            </div>
          )}
          {covered ? <Button onClick={covered.leave}>{covered.back}</Button> : children}
        </div>
      </div>
    </Into>
  );
}

/** Other ways to do what this button does, which is `plain` if it is not the filled one. They change what it says, and only it does something. */
export function Ways<T extends string>({ of, value, onValue, plain = false, children }: { of: Record<T, string>; value: T; onValue: (value: T) => void; plain?: boolean; children: ReactNode }) {
  // A proposal can add “As a draft” and move the button while the pointer is on its way to “Only accept”.
  const [opened, setOpened] = useState<{ at: DOMRect; rows: Record<T, string> }>();
  return (
    <div data-ways="" className="flex min-w-0 items-end gap-px @max-xl:flex-auto [&>.act]:min-w-0 [&>.act]:flex-auto [&>.act>button]:rounded-r-none">
      {children}
      <DropdownMenu onOpenChange={(open, { trigger }) => setOpened(open && trigger ? { at: trigger.getBoundingClientRect(), rows: of } : undefined)}>
        <DropdownMenuTrigger aria-label="Other ways" className={cn(buttonVariants({ variant: plain ? "outline" : "default", size: "icon" }), "h-auto w-8 self-stretch rounded-l-none [.act:has(>button[aria-disabled=true])+&]:border [.act:has(>button[aria-disabled=true])+&]:border-dashed [.act:has(>button[aria-disabled=true])+&]:border-input [.act:has(>button[aria-disabled=true])+&]:bg-transparent [.act:has(>button[aria-disabled=true])+&]:text-muted-foreground @max-xl:h-11 @max-xl:self-auto")}><ChevronDown /></DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" anchor={opened && { getBoundingClientRect: () => opened.at }}>
          <DropdownMenuRadioGroup value={value} onValueChange={(next) => onValue(next as T)}>
            {(Object.entries(opened?.rows ?? of) as [T, string][]).map(([name, says]) => <DropdownMenuRadioItem key={name} value={name} disabled={of[name] !== says}>{says}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
