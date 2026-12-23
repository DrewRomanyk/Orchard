import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cn } from "cn";

type Styled<T> = Omit<T, "className"> & { className?: string };

export const Tabs = TabsPrimitive.Root;

export function TabsList({ className, ...props }: Styled<TabsPrimitive.List.Props>) {
  return <TabsPrimitive.List data-slot="tabs-list" className={cn("flex gap-4.5 overflow-x-auto border-b border-border", className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: Styled<TabsPrimitive.Tab.Props>) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(
        "flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 border-transparent pt-1 pb-1.5 text-base font-semibold whitespace-nowrap text-muted-foreground transition-colors duration-100 select-none hover:text-foreground focus-visible:-outline-offset-2 data-active:border-primary data-active:text-foreground forced-colors:not-data-active:border-[Canvas] data-disabled:cursor-not-allowed data-disabled:opacity-60 touch:min-h-touch",
        className,
      )}
      {...props}
    />
  );
}

/** The one that was left is inert at once, but would stay in sight until the next frame. */
export function TabsContent({ className, ...props }: Styled<TabsPrimitive.Panel.Props>) {
  return <TabsPrimitive.Panel data-slot="tabs-content" className={cn("pt-3.5 inert:hidden", className)} {...props} />;
}
