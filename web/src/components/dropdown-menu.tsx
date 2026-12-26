import type { ComponentProps } from "react";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { cn } from "cn";
import { LeavesFocus } from "../ui/focus.ts";
import { Check, ChevronRight } from "./icons.tsx";
import { heading, line, popup, row } from "./popup.ts";

type Styled<T> = Omit<T, "className"> & { className?: string };

export const DropdownMenu = MenuPrimitive.Root;
export const DropdownMenuTrigger = MenuPrimitive.Trigger;
export const DropdownMenuGroup = MenuPrimitive.Group;
export const DropdownMenuRadioGroup = MenuPrimitive.RadioGroup;
export const DropdownMenuSub = MenuPrimitive.SubmenuRoot;

export function DropdownMenuContent({
  align = "start", alignOffset = 0, side = "bottom", sideOffset = 4, className, children, ...props
}: Styled<MenuPrimitive.Popup.Props> & Pick<MenuPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset">) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner className="isolate z-50 outline-none" {...{ align, alignOffset, side, sideOffset }}>
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          className={cn(popup, "max-h-(--available-height) min-w-44 max-w-80 overflow-y-auto p-1 outline-none", className)}
          {...props}
        >
          <LeavesFocus />
          {children}
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

export function DropdownMenuLabel({ className, ...props }: Styled<MenuPrimitive.GroupLabel.Props>) {
  return <MenuPrimitive.GroupLabel data-slot="dropdown-menu-label" className={cn(heading, className)} {...props} />;
}

export function DropdownMenuItem({
  className, variant = "default", ...props
}: Styled<MenuPrimitive.Item.Props> & { variant?: "default" | "destructive" }) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      className={cn(row, variant === "destructive" && "text-destructive data-highlighted:bg-destructive-soft data-highlighted:outline-destructive", className)}
      {...props}
    />
  );
}

/** Leads to another page. */
export function DropdownMenuLink({ className, ...props }: Styled<MenuPrimitive.LinkItem.Props>) {
  return <MenuPrimitive.LinkItem data-slot="dropdown-menu-link" closeOnClick className={cn(row, "text-foreground no-underline", className)} {...props} />;
}

/** Stays open after a tap, so that one can choose several. */
export function DropdownMenuCheckboxItem({ className, children, ...props }: Styled<MenuPrimitive.CheckboxItem.Props>) {
  return (
    <MenuPrimitive.CheckboxItem data-slot="dropdown-menu-checkbox-item" className={cn(row, "pl-8", className)} {...props}>
      <MenuPrimitive.CheckboxItemIndicator className="absolute left-2 text-primary"><Check /></MenuPrimitive.CheckboxItemIndicator>
      {children}
    </MenuPrimitive.CheckboxItem>
  );
}

export function DropdownMenuRadioItem({ className, children, ...props }: Styled<MenuPrimitive.RadioItem.Props>) {
  return (
    <MenuPrimitive.RadioItem data-slot="dropdown-menu-radio-item" closeOnClick className={cn(row, "pl-8", className)} {...props}>
      <MenuPrimitive.RadioItemIndicator className="absolute left-2 text-primary"><Check /></MenuPrimitive.RadioItemIndicator>
      {children}
    </MenuPrimitive.RadioItem>
  );
}

export function DropdownMenuSubTrigger({ className, children, ...props }: Styled<MenuPrimitive.SubmenuTrigger.Props>) {
  return (
    <MenuPrimitive.SubmenuTrigger data-slot="dropdown-menu-sub-trigger" className={cn(row, "data-popup-open:bg-accent", className)} {...props}>
      {children}
      <ChevronRight className="ml-auto" />
    </MenuPrimitive.SubmenuTrigger>
  );
}

export function DropdownMenuSubContent(props: ComponentProps<typeof DropdownMenuContent>) {
  return <DropdownMenuContent data-slot="dropdown-menu-sub-content" alignOffset={-5} side="right" sideOffset={0} {...props} />;
}

export function DropdownMenuSeparator({ className, ...props }: Styled<MenuPrimitive.Separator.Props>) {
  return <MenuPrimitive.Separator data-slot="dropdown-menu-separator" className={cn(line, className)} {...props} />;
}

/** Only shows the keys. Whoever uses it makes them work. */
export function DropdownMenuShortcut({ className, ...props }: ComponentProps<"kbd">) {
  return <kbd data-slot="dropdown-menu-shortcut" className={cn("ml-auto pl-4 font-sans text-xs text-muted-foreground", className)} {...props} />;
}
