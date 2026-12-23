import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";
import { cn } from "cn";
import { ChevronRight } from "./icons.tsx";

type Styled<T> = Omit<T, "className"> & { className?: string };

export const Collapsible = CollapsiblePrimitive.Root;

export function CollapsibleTrigger({ className, children, ...props }: Styled<CollapsiblePrimitive.Trigger.Props>) {
  return (
    <CollapsiblePrimitive.Trigger
      data-slot="collapsible-trigger"
      className={cn(
        "group/trigger flex min-h-8 cursor-pointer items-center gap-1.5 rounded-sm text-base font-semibold select-none data-disabled:cursor-not-allowed data-disabled:text-muted-foreground touch:min-h-touch [&_svg]:size-4 [&_svg]:shrink-0",
        className,
      )}
      {...props}
    >
      <ChevronRight className="text-muted-foreground transition-transform duration-100 group-data-panel-open/trigger:rotate-90" />
      {children}
    </CollapsiblePrimitive.Trigger>
  );
}

/** With `hiddenUntilFound`, the search of the browser finds what is folded away and opens it. */
export function CollapsibleContent({ className, ...props }: Styled<CollapsiblePrimitive.Panel.Props>) {
  return (
    <CollapsiblePrimitive.Panel
      data-slot="collapsible-content"
      className={cn("h-(--collapsible-panel-height) overflow-clip transition-[height] duration-150 data-starting-style:h-0 data-ending-style:h-0", className)}
      {...props}
    />
  );
}
