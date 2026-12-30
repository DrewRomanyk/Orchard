import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cn } from "cn";
import type { ComponentProps, ReactNode } from "react";
import { menuOf, MoreAbout } from "../ui/more.tsx";
import { Close } from "./icons.tsx";

type Styled<T> = Omit<T, "className"> & { className?: string };

/** The arrow keys go from one tab to the next, and only Enter, Space or a tap opens one. */
export const Tabs = TabsPrimitive.Root;

/** Tabs that have no room scroll sideways, also with a wheel that only goes up and down. */
export const TabsList = ({ className, ...props }: Styled<TabsPrimitive.List.Props>) => (
  <TabsPrimitive.List data-slot="tabs-list" className={cn("flex min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none]", className)}
    onWheel={({ currentTarget, deltaX, deltaY }) => { if (!deltaX) currentTarget.scrollLeft += deltaY; }} {...props} />
);

/**
 * One tab, which shadcn/ui cannot close. `label` is all of its name, `closes` what the button at its end says. That button is
 * no step of its own for the keyboard, which closes a tab with Delete. On a touch screen only the open tab has room for it.
 */
export function TabsTab({ value, label, menu, closes, onClose, className, children }: { value: string; label: string; menu?: { about: string; name: string }; closes: string; onClose: () => void; className?: string; children: ReactNode }) {
  return (
    <div role="presentation" data-tab={value} onAuxClick={({ button }) => { if (button === 1) onClose(); }} className={cn(
      "group/tab relative flex h-8 max-w-48 shrink-0 items-center rounded-md border border-transparent text-sm font-semibold text-muted-foreground hover:bg-hover hover:text-foreground has-aria-selected:border-border has-aria-selected:bg-accent has-aria-selected:text-foreground forced-colors:has-aria-selected:border-[SelectedItem] touch:h-[calc(var(--spacing-touch)+2px)]", className,
    )}>
      <TabsPrimitive.Tab data-slot="tabs-tab" value={value} aria-label={label} title={label} {...(menu && menuOf(menu.about))} aria-keyshortcuts={menu ? "Delete Shift+F10" : "Delete"}
        onKeyDown={(event) => { if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); onClose(); } }}
        className="flex h-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent pr-1 pl-2 outline-none select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring touch:pr-2.5 aria-selected:touch:pr-0 [&_svg]:pointer-events-none">
        {children}
      </TabsPrimitive.Tab>
      {menu && <MoreAbout {...menu} className="size-touch shrink-0" />}
      <button type="button" tabIndex={-1} aria-label={closes} title={`${closes} (Delete)`} onClick={onClose}
        className="mr-1 grid size-5.5 shrink-0 cursor-pointer place-items-center rounded-sm border-0 bg-transparent text-muted-foreground hover:bg-border hover:text-foreground touch:mr-0 touch:size-touch touch:group-not-has-aria-selected/tab:hidden [&_svg]:size-3.5"><Close /></button>
    </div>
  );
}

export const TabsContent = ({ className, ...props }: Styled<ComponentProps<typeof TabsPrimitive.Panel>>) => <TabsPrimitive.Panel data-slot="tabs-content" tabIndex={-1} className={cn("outline-none", className)} {...props} />;
