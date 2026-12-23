import type { ReactNode } from "react";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Button } from "./button.tsx";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./dialog.tsx";
import { Close, Search } from "./icons.tsx";
import { heading, row } from "./popup.ts";

export interface Found {
  id: string;
  /** What the search looks at. */
  label: string;
  /** Said after it, such as the project of a task. */
  detail?: string;
  icon?: ReactNode;
  /** Only shows the keys. Whoever uses it makes them work. */
  shortcut?: string;
}

export interface FoundGroup {
  label: string;
  items: Found[];
}

/**
 * The search over everything. The arrow keys move through the rows while the focus stays in the field,
 * Enter picks, and Escape or the button beside the field closes.
 *
 * shadcn/ui takes `cmdk` for this, which brings a second set of primitives with it. Base UI has the same.
 */
export function CommandDialog({ open, onOpenChange, title, description, placeholder, groups, empty, onPick }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  placeholder: string;
  groups: FoundGroup[];
  /** Said if nothing fits. */
  empty: string;
  onPick: (item: Found) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="top-[12dvh] flex max-h-[min(30rem,76dvh)] max-w-xl translate-y-0 flex-col gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        <Autocomplete.Root items={groups} inline open autoHighlight="always" keepHighlight itemToStringValue={(item: Found) => item.label}>
          <div className="flex items-center gap-2.5 border-b border-border pr-2 pl-3.5">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <Autocomplete.Input
              data-slot="command-input"
              aria-label={title}
              placeholder={placeholder}
              className="min-h-11 w-full bg-transparent text-lg outline-none placeholder:text-muted-foreground touch:text-field"
            />
            <DialogClose render={<Button variant="ghost" size="icon" aria-label="Close search" />}><Close /></DialogClose>
          </div>
          <Autocomplete.Empty>
            <div className="px-3.5 py-6 text-center text-muted-foreground">{empty}</div>
          </Autocomplete.Empty>
          <Autocomplete.List aria-label="Results" data-slot="command-list" className="min-h-0 scroll-py-1 overflow-y-auto p-1 empty:hidden">
            {(group: FoundGroup) => (
              <Autocomplete.Group key={group.label} items={group.items}>
                <Autocomplete.GroupLabel className={heading}>{group.label}</Autocomplete.GroupLabel>
                <Autocomplete.Collection>
                  {(item: Found) => (
                    <Autocomplete.Item
                      key={item.id}
                      value={item}
                      className={row}
                      onClick={() => {
                        onOpenChange(false);
                        onPick(item);
                      }}
                    >
                      {item.icon}
                      <span className="truncate">{item.label}</span>
                      {item.detail && <span className="truncate text-sm text-muted-foreground">{item.detail}</span>}
                      {item.shortcut && <kbd className="ml-auto pl-4 font-sans text-xs text-muted-foreground">{item.shortcut}</kbd>}
                    </Autocomplete.Item>
                  )}
                </Autocomplete.Collection>
              </Autocomplete.Group>
            )}
          </Autocomplete.List>
        </Autocomplete.Root>
      </DialogContent>
    </Dialog>
  );
}
