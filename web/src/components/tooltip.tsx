import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { cn } from "cn";

/** Put one around the page. After the first tooltip, the next one beside it opens at once. */
export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

/**
 * A screen reader does not read it and a finger cannot open it. So it only repeats the name that the
 * trigger has anyway, as `aria-label` or as text, and never holds the only words about something.
 */
export function TooltipContent({
  className, side = "top", sideOffset = 6, align = "center", ...props
}: Omit<TooltipPrimitive.Popup.Props, "className"> & { className?: string } & Pick<TooltipPrimitive.Positioner.Props, "align" | "side" | "sideOffset">) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner className="isolate z-50" {...{ side, sideOffset, align }}>
        <TooltipPrimitive.Popup
          data-slot="tooltip-content"
          className={cn(
            "max-w-72 origin-(--transform-origin) rounded-sm bg-foreground px-2.5 py-1 font-sans text-xs font-medium text-background transition-[scale,opacity] duration-100 data-starting-style:scale-97 data-starting-style:opacity-0 data-ending-style:opacity-0 data-instant:transition-none",
            className,
          )}
          {...props}
        />
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}
