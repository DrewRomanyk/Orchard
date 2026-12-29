import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "cn";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { LeavesFocus, useGoesWithPage } from "../ui/focus.ts";
import { popup } from "./popup.ts";

type Styled<T> = Omit<T, "className"> & { className?: string };

export const Popover = (props: Omit<PopoverPrimitive.Root.Props, "actionsRef">) => <PopoverPrimitive.Root actionsRef={useGoesWithPage()} {...props} />;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverClose = PopoverPrimitive.Close;

/** Its side of the button, and whether it has chosen it for as long as it is open. */
interface Stays { side?: "top" | "bottom"; chosen: boolean }
/** A side of the button with less room than this (`max-h-60`) is too small to read a list in. */
const LITTLE = 240;

/**
 * Only when it opens does it choose its side, by whether that much of it fits. Then it stays there and what grows scrolls
 * in it, or it would jump away under the owner's finger.
 */
function StaysThere({ keep }: { keep: (stays: Stays) => void }) {
  const at = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    let choosing = 0, looking: number;
    const box = () => at.current?.closest<HTMLElement>("[data-side]");
    const side = () => { const now = box()?.dataset["side"]; return now === "top" || now === "bottom" ? { side: now } : {}; };
    const hold = () => { cancelAnimationFrame(choosing); choosing = 0; flushSync(() => keep({ ...side(), chosen: true })); };
    // It has a place by then, and nothing was drawn yet.
    const settle = () => { cancelAnimationFrame(choosing); choosing = requestAnimationFrame(hold); };
    // From the side where it is, which it only leaves if that is too small by now.
    const anew = () => { flushSync(() => keep({ ...side(), chosen: false })); settle(); };
    // The owner can move its button to where it has no room any more.
    const scrolled = (event: Event) => {
      if (box()?.contains(event.target as Node)) return;
      cancelAnimationFrame(looking);
      looking = requestAnimationFrame(() => { const one = box(); if (one && parseFloat(getComputedStyle(one).getPropertyValue("--available-height")) < LITTLE) anew(); });
    };
    // At once, because whatever moves the page before the next frame makes Base UI look again, from the side that it has just left.
    const moved = new MutationObserver(() => { if (choosing) hold(); });
    moved.observe(box()!, { attributeFilter: ["data-side"] });
    settle();
    window.addEventListener("resize", anew);
    window.addEventListener("scroll", scrolled, true);
    return () => { moved.disconnect(); cancelAnimationFrame(choosing); cancelAnimationFrame(looking); window.removeEventListener("resize", anew); window.removeEventListener("scroll", scrolled, true); keep({ chosen: false }); };
  }, [keep]);
  return <span ref={at} hidden />;
}

/**
 * Give it an `aria-label`. For a list of things to do take the menu, which has the keys for that. `first` gets the focus, or
 * else the window itself. `fits` lets it cover its button where there is no room for all of it.
 */
export function PopoverContent({ align = "start", side = "bottom", sideOffset = 4, anchor, fits = false, first, className, children, ...props }: Styled<Omit<PopoverPrimitive.Popup.Props, "initialFocus" | "ref">> & { fits?: boolean; first?: (by: string) => HTMLElement | null } & Pick<PopoverPrimitive.Positioner.Props, "align" | "side" | "sideOffset" | "anchor">) {
  const [stays, keep] = useState<Stays>({ chosen: false });
  const box = useRef<HTMLDivElement>(null);
  // It has no place yet, so the page would scroll to wherever it still is.
  const focuses = (by: string) => { (first?.(by) ?? box.current)?.focus({ preventScroll: true }); return false; };
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner className="isolate z-50 outline-none" collisionPadding={8} positionMethod={fits ? "fixed" : "absolute"} side={stays.side ?? side} collisionAvoidance={fits ? { side: "shift", align: "shift", fallbackAxisSide: "none" } : { side: stays.chosen ? "none" : "flip", fallbackAxisSide: "none" }} {...{ align, sideOffset, anchor }}>
        <PopoverPrimitive.Popup ref={box} data-slot="popover-content" initialFocus={focuses} className={cn(popup, fits || stays.chosen ? "max-h-(--available-height)" : "max-h-60", "max-w-(--available-width) overflow-y-auto outline-none", className)} {...props}>
          <LeavesFocus />
          <StaysThere keep={keep} />
          {children}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}
