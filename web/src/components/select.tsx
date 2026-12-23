import { createContext, use, useId } from "react";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { cn } from "cn";
import { Check, ChevronDown, ChevronUp } from "./icons.tsx";
import { heading, line, popup, row } from "./popup.ts";

type Styled<T> = Omit<T, "className"> & { className?: string };

/** Base UI names the field after its `SelectName`, but not the list that opens. */
const NameContext = createContext<string | undefined>(undefined);

/**
 * Give it `items`, a record from each value to its name, so that the closed field can show the name.
 * It always holds a `SelectName`, which names the field and the list. The class `sr-only` hides one.
 */
export function Select<Value, Multiple extends boolean | undefined = false>(props: SelectPrimitive.Root.Props<Value, Multiple>) {
  const id = useId();
  return <NameContext value={id}><SelectPrimitive.Root {...props} /></NameContext>;
}

export const SelectGroup = SelectPrimitive.Group;

/** A tap on it goes to the field. */
export function SelectName({ className, children, ...props }: Styled<SelectPrimitive.Label.Props>) {
  return (
    <SelectPrimitive.Label data-slot="select-name" className={cn("text-sm font-semibold", className)} {...props}>
      <span id={use(NameContext)}>{children}</span>
    </SelectPrimitive.Label>
  );
}

export function SelectValue({ className, ...props }: Styled<SelectPrimitive.Value.Props>) {
  return <SelectPrimitive.Value data-slot="select-value" className={cn("truncate data-placeholder:text-muted-foreground", className)} {...props} />;
}

export function SelectTrigger({ className, children, ...props }: Styled<SelectPrimitive.Trigger.Props>) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(
        "flex min-h-8.5 w-fit max-w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-background py-1 pr-2 pl-3 text-base transition-colors duration-100 select-none hover:bg-hover aria-invalid:border-destructive data-disabled:cursor-not-allowed data-disabled:border-dashed data-disabled:bg-transparent data-disabled:text-muted-foreground touch:min-h-11",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon className="shrink-0 text-muted-foreground"><ChevronDown className="size-4" /></SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

/** Opens with the chosen row above the field, as on a Mac. On touch, or without the room, it opens below. */
export function SelectContent({
  className, children, side = "bottom", sideOffset = 4, align = "start", alignItemWithTrigger = true, ...props
}: Styled<SelectPrimitive.Popup.Props> & Pick<SelectPrimitive.Positioner.Props, "align" | "side" | "sideOffset" | "alignItemWithTrigger">) {
  return (
    // Without this it adds a style element, which the Host's policy refuses. theme.css has the rule.
    <CSPProvider disableStyleElements>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner className="isolate z-50 outline-none select-none" {...{ side, sideOffset, align, alignItemWithTrigger }}>
          <SelectPrimitive.Popup data-slot="select-content" className={cn(popup, "min-w-(--anchor-width) data-[side=none]:transition-none", className)} {...props}>
            <SelectPrimitive.ScrollUpArrow className="absolute inset-x-0 top-0 z-10 flex h-6 items-center justify-center rounded-t-lg bg-popover"><ChevronUp className="size-4" /></SelectPrimitive.ScrollUpArrow>
            <SelectPrimitive.List aria-labelledby={use(NameContext)} className="max-h-(--available-height) scroll-py-6 overflow-y-auto p-1">{children}</SelectPrimitive.List>
            <SelectPrimitive.ScrollDownArrow className="absolute inset-x-0 bottom-0 z-10 flex h-6 items-center justify-center rounded-b-lg bg-popover"><ChevronDown className="size-4" /></SelectPrimitive.ScrollDownArrow>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </CSPProvider>
  );
}

export function SelectLabel({ className, ...props }: Styled<SelectPrimitive.GroupLabel.Props>) {
  return <SelectPrimitive.GroupLabel data-slot="select-label" className={cn(heading, className)} {...props} />;
}

export function SelectItem({ className, children, ...props }: Styled<SelectPrimitive.Item.Props>) {
  return (
    <SelectPrimitive.Item data-slot="select-item" className={cn(row, "pr-8 pl-3", className)} {...props}>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute right-2 text-primary"><Check /></SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

export function SelectSeparator({ className, ...props }: Styled<SelectPrimitive.Separator.Props>) {
  return <SelectPrimitive.Separator data-slot="select-separator" className={cn(line, className)} {...props} />;
}
