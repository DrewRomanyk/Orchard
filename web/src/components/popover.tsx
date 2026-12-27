import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "cn";
import { LeavesFocus } from "../ui/focus.ts";
import { popup } from "./popup.ts";

type Styled<T> = Omit<T, "className"> & { className?: string };

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

/** Give it an `aria-label`. For a list of things to do take the menu, which has the keys for that. */
export function PopoverContent({ align = "start", side = "bottom", sideOffset = 4, anchor, className, children, ...props }: Styled<PopoverPrimitive.Popup.Props> & Pick<PopoverPrimitive.Positioner.Props, "align" | "side" | "sideOffset" | "anchor">) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner className="isolate z-50 outline-none" collisionPadding={8} {...{ align, side, sideOffset, anchor }}>
        <PopoverPrimitive.Popup data-slot="popover-content" className={cn(popup, "max-h-(--available-height) max-w-(--available-width) overflow-y-auto outline-none", className)} {...props}>
          <LeavesFocus />
          {children}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}
