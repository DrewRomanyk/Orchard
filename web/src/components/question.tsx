import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "cn";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { closed, instead as title, useComesBack } from "../ui/focus.ts";
import { Button } from "./button.tsx";
import { Close } from "./icons.tsx";
import { Popover, PopoverClose, PopoverContent } from "./popover.tsx";

/** Where a button stands on the screen. Of a frame only its top is sure to be in sight, and nobody knows where in it the tap was. */
function placeOf(one: Element | null): DOMRect {
  if (!one) return new DOMRect(innerWidth / 2, 0, 0, 0);
  const { x, y, width, height, bottom } = one.getBoundingClientRect();
  return one instanceof HTMLIFrameElement ? new DOMRect(x, Math.min(Math.max(y, 0), bottom), width, 0) : new DOMRect(x, y, width, height);
}

/**
 * What has to be read before a yes, on the button that asks for it. That is whatever has the focus once the menu it may have come
 * from is gone. `instead` has the place, and the focus afterwards, if that button is no more. It needs a `QuestionTitle`.
 *
 * It stays where it opened, whatever comes on the page behind it. A yes that moves during a tap is none, or another one.
 */
export function Question({ open, close, instead, className, children }: { open: boolean; close: () => void; instead?: () => HTMLElement | null; className?: string; children: ReactNode }) {
  const from = useRef<Element | null>(null);
  const [place, stand] = useState<DOMRect>();
  const button = () => (from.current?.isConnected && from.current !== document.body ? from.current : (instead ?? title)()) as HTMLElement | null;
  useEffect(() => {
    if (!open) return undefined;
    let gone = false;
    const look = () => { if (!gone) stand(placeOf(button())); };
    void closed().then(() => {
      if (gone) return;
      from.current = document.activeElement;
      look();
    });
    // A window of another size is a new place for it, once a panel has moved too.
    const later = () => requestAnimationFrame(look);
    window.addEventListener("resize", later);
    return () => {
      gone = true;
      window.removeEventListener("resize", later);
      stand(undefined);
    };
  }, [open]);
  // It has no place then, so the popover does not know that it was open.
  useComesBack(() => { if (open) close(); });
  // It fades out where it stood.
  const last = useRef(place);
  if (place) last.current = place;
  const low = last.current !== undefined && last.current.y + last.current.height / 2 > innerHeight / 2;
  return (
    <Popover open={open && place !== undefined} onOpenChange={(is) => { if (!is) close(); }} modal>
      <PopoverContent align="end" side={low ? "top" : "bottom"} fits anchor={{ getBoundingClientRect: () => last.current ?? new DOMRect() }} finalFocus={() => button() ?? true}
        className={cn("grid w-128 grid-cols-[minmax(0,1fr)] gap-4 p-5 wrap-anywhere has-data-[slot=dialog-footer]:scroll-pb-24 has-data-[slot=dialog-footer]:pb-0", className)}>
        {children}
        <PopoverClose render={<Button variant="ghost" size="icon" className="absolute top-3 right-3" aria-label="Close" />}><Close /></PopoverClose>
      </PopoverContent>
    </Popover>
  );
}

export const QuestionTitle = ({ className, ...props }: Omit<PopoverPrimitive.Title.Props, "className"> & { className?: string }) => <PopoverPrimitive.Title className={cn("text-lg font-semibold text-balance", className)} {...props} />;
export const QuestionText = ({ className, ...props }: Omit<PopoverPrimitive.Description.Props, "className"> & { className?: string }) => <PopoverPrimitive.Description className={cn("text-muted-foreground", className)} {...props} />;
