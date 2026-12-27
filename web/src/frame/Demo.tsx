import { Popover } from "@base-ui/react/popover";
import { cn } from "cn";
import { popup } from "../components/popup.ts";
import { useDemo } from "../ui/use.ts";

const IS = "This is a demo";
const SAYS = "No model is asked. Everything here is gone when Orchard stops.";

/** Says in the bar on top that nothing here is real work, and the rest to whoever asks. */
export const Demo = ({ className }: { className?: string }) => useDemo() && (
  <Popover.Root>
    <Popover.Trigger title={`${IS}. ${SAYS}`} className={cn("group ml-2 flex shrink-0 cursor-pointer items-center touch:min-h-touch touch:min-w-touch touch:justify-center", className)}>
      <span className="flex min-h-6 items-center rounded-full border border-border bg-muted px-2 text-xs font-medium text-muted-foreground group-hover:text-foreground">Demo</span>
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner sideOffset={6} align="start" collisionPadding={8} className="isolate z-50">
        <Popover.Popup className={cn(popup, "max-w-[min(18rem,var(--available-width))] px-3.5 py-2.5")}>
          <Popover.Title className="text-base font-semibold tracking-normal">{IS}</Popover.Title>
          <Popover.Description className="text-sm text-muted-foreground">{SAYS}</Popover.Description>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>
);
