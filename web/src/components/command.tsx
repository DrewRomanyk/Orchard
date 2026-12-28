import { useState, type ReactNode } from "react";
import { OneLine } from "../text/Text.tsx";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Button } from "./button.tsx";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./dialog.tsx";
import { Close, Search } from "./icons.tsx";
import { heading, row } from "./popup.ts";

export interface Found {
  id: string;
  /** What the search looks at. */
  label: string;
  /** Stands before it and is no part of the name, such as the short name of a task. */
  before?: ReactNode;
  /** Stands after it, such as the project of a task. */
  detail?: ReactNode;
  icon?: ReactNode;
  /** For whoever uses it. */
  to?: string;
  /** Only shows the keys. Whoever uses it makes them work. */
  shortcut?: string;
}

export interface FoundGroup {
  label: string;
  items: Found[];
}

interface Searching {
  title: string;
  placeholder: string;
  /** What fits the words typed so far, in the order it is shown. */
  groups: (query: string) => FoundGroup[];
  /** Said if nothing fits. */
  empty: string;
  onPick: (item: Found) => void;
}

/**
 * The search over everything. The arrow keys move through the rows while the focus stays in the field,
 * Enter picks, and Escape or the button beside the field closes.
 *
 * shadcn/ui takes `cmdk` for this, which brings a second set of primitives with it. Base UI has the same.
 */
export function CommandDialog({ open, onOpenChange, description, finalFocus, onPick, ...search }: Searching & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description: string;
  /** What takes the focus afterwards. `from` had it before, if it is still there. Without this it goes back. */
  finalFocus?: (from: HTMLElement | null) => HTMLElement | false | null;
}) {
  // Each search starts empty, also if it is opened again while the last one is still fading out.
  const [{ was, round, from }, setRound] = useState({ was: open, round: 0, from: null as Element | null });
  // The field takes the focus as soon as it is there, so this is the last moment to see where it was.
  if (was !== open) setRound({ was: open, round: round + (open ? 1 : 0), from: open ? document.activeElement : from });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent finalFocus={() => {
        // It can still be there and have made room meanwhile, as the bar on a small screen does.
        const there = from?.checkVisibility() && !from.closest("[data-closed]") ? from as HTMLElement : null;
        return (finalFocus ? finalFocus(there) : there) ?? true;
      }} showCloseButton={false} className="top-[12dvh] flex max-h-[min(30rem,76dvh)] max-w-xl translate-y-0 flex-col gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">{search.title}</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        <Inside key={round} {...search} onPick={(item) => {
          onOpenChange(false);
          onPick(item);
        }} />
      </DialogContent>
    </Dialog>
  );
}

function Inside({ title, placeholder, groups, empty, onPick }: Searching) {
  const [query, setQuery] = useState("");
  return (
    <Autocomplete.Root
      items={groups(query)} mode="none" value={query} inline open autoHighlight="always" keepHighlight
      // Picking a row would write its name here.
      onValueChange={(next, { reason }) => { if (reason !== "item-press") setQuery(next); }}
      itemToStringValue={(item: Found) => item.label}
    >
      <div className="flex items-center gap-2.5 border-b border-border pr-2 pl-3.5">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <Autocomplete.Input
          data-slot="command-input"
          // At once, so nothing typed right after opening is lost.
          autoFocus
          aria-label={title}
          placeholder={placeholder}
          className="min-h-11 w-full border-0 bg-transparent p-0 text-lg outline-none placeholder:text-muted-foreground touch:text-field"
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
                <Autocomplete.Item key={item.id} value={item} className={row} onClick={() => onPick(item)}>
                  {item.icon}
                  {item.before}{item.before && " "}
                  <OneLine text={item.label} />{" "}
                  {item.detail && <span className="ml-auto max-w-2/5 min-w-0 shrink-0 pl-2 text-sm text-muted-foreground">{item.detail}</span>}
                  {item.shortcut && <kbd className="ml-auto pl-4 font-sans text-xs text-muted-foreground">{item.shortcut}</kbd>}
                </Autocomplete.Item>
              )}
            </Autocomplete.Collection>
          </Autocomplete.Group>
        )}
      </Autocomplete.List>
    </Autocomplete.Root>
  );
}
