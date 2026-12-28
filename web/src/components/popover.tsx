import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "cn";
import { useEffect, useRef, useState } from "react";
import { LeavesFocus } from "../ui/focus.ts";
import { popup } from "./popup.ts";

type Styled<T> = Omit<T, "className"> & { className?: string };

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverClose = PopoverPrimitive.Close;

/** What opened below its button stays below it, also if it grows. Else it would jump to the other side under the owner's finger. */
function StaysThere({ keep }: { keep: (side: "top" | "bottom" | undefined) => void }) {
  const at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let timer: number;
    const side = () => { const now = at.current?.closest<HTMLElement>("[data-side]")?.dataset["side"]; if (now === "top" || now === "bottom") keep(now); };
    const settle = () => { clearTimeout(timer); timer = window.setTimeout(side, 100); };
    // A window of another size is a new place for it.
    const anew = () => { keep(undefined); settle(); };
    settle();
    window.addEventListener("resize", anew);
    return () => { clearTimeout(timer); window.removeEventListener("resize", anew); keep(undefined); };
  }, [keep]);
  return <span ref={at} hidden />;
}

/**
 * Give it an `aria-label`. For a list of things to do take the menu, which has the keys for that. `first` gets the focus, or
 * else the window itself. `fits` lets it cover its button where there is no room for all of it.
 */
export function PopoverContent({ align = "start", side = "bottom", sideOffset = 4, anchor, fits = false, first, className, children, ...props }: Styled<Omit<PopoverPrimitive.Popup.Props, "initialFocus" | "ref">> & { fits?: boolean; first?: (by: string) => HTMLElement | null } & Pick<PopoverPrimitive.Positioner.Props, "align" | "side" | "sideOffset" | "anchor">) {
  const [stays, keep] = useState<"top" | "bottom">();
  const box = useRef<HTMLDivElement>(null);
  // It has no place yet, so the page would scroll to wherever it still is.
  const focuses = (by: string) => { (first?.(by) ?? box.current)?.focus({ preventScroll: true }); return false; };
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner className="isolate z-50 outline-none" collisionPadding={8} positionMethod={fits ? "fixed" : "absolute"} side={stays ?? side} collisionAvoidance={fits ? { side: "shift", align: "shift", fallbackAxisSide: "none" } : { side: "flip", fallbackAxisSide: "none" }} {...{ align, sideOffset, anchor }}>
        <PopoverPrimitive.Popup ref={box} data-slot="popover-content" initialFocus={focuses} className={cn(popup, "max-h-(--available-height) max-w-(--available-width) overflow-y-auto outline-none", className)} {...props}>
          <LeavesFocus />
          <StaysThere keep={keep} />
          {children}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}
