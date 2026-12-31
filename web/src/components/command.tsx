import { Fragment, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { cn } from "cn";
import { Inert, OneLine } from "../text/Text.tsx";
import { missOf, UNCLEAR, type Miss } from "../ui/moved.ts";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Button } from "./button.tsx";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./dialog.tsx";
import { Check, Close, Search } from "./icons.tsx";
import { Popover, PopoverClose, PopoverContent } from "./popover.tsx";
import { heading, line, row } from "./popup.ts";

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
  /** It is the one that counts now. */
  on?: boolean;
  /** Why nobody can pick it now. It stays there to be read, so the row says so itself. */
  off?: string | undefined;
  /** It only opens something, so it goes also while `off` holds back every other row. */
  opens?: true;
}

export interface FoundGroup {
  /** Without one, a line stands above it. */
  label?: string | undefined;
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

/** What only a menu on a button needs. */
interface InMenu {
  close: ReactNode;
  /** One tap decides here, so Enter picks nothing before the owner typed or moved to a row. */
  decides?: boolean;
  /** No row takes a tap now. `foot` says why. */
  off?: boolean;
  /** Stand at the end, whatever is typed. */
  last?: Found[];
  /** Said in place of the rows until they are here. */
  waits?: ReactNode;
  /** Stands below the rows, so it never moves one of them. */
  foot?: ReactNode;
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
        <Inside key={round} {...search} close={<DialogClose render={<Button variant="ghost" size="icon" aria-label="Close search" />}><Close /></DialogClose>} onPick={(item) => {
          onOpenChange(false);
          onPick(item);
        }} />
      </DialogContent>
    </Dialog>
  );
}

/** A finger brings up the keyboard only when it taps the field. It would cover half of the rows. */
const byFinger = () => matchMedia("(pointer: coarse)").matches;
/**
 * Rows that came or moved by themselves take no tap for so long, in milliseconds. A finger can have been on its way to something else.
 * Nor does a row take Enter that a key from before it came has marked: nobody has read it yet.
 */
const SETTLES = 500;
/** Nobody aims at anything in a menu that has been open for less than this. */
const OPENED = 300;

function Inside({ title, placeholder, groups, empty, onPick, close, decides = false, off = false, last, waits, foot }: Searching & InMenu) {
  const [query, setQuery] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const here = waits === undefined;
  const found = here ? groups(query) : [];
  const items = last && here ? [...found, { items: last }] : found;
  // What comes by itself can move the rows, or a reason in one of them. What the owner typed is no surprise.
  const stands = here && JSON.stringify(found.flatMap((one) => one.items.map((item) => [item.id, item.off])));
  const was = useRef({ query, stands });
  const [opened] = useState(() => performance.now());
  const [missed, miss] = useState<Miss>();
  // An arrow key that comes before the rows is not lost: it marks the first one once they are there.
  const [ahead, setAhead] = useState(false);
  const blind = useRef(false);
  const came = useRef(0);
  useLayoutEffect(() => { if (here) came.current = performance.now(); }, [here]);
  // Typing changes the rows too, but must neither cancel nor restart the guard for rows that arrived by themselves.
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = { query, stands };
    const own = list.current;
    if (!own || before.query !== query || before.stands === stands || performance.now() - opened < OPENED) return;
    own.dataset["moved"] = "";
    clearTimeout(timer.current);
    timer.current = setTimeout(() => delete own.dataset["moved"], SETTLES);
  }, [query, stands, opened]);
  const pick = (item: Found, { detail: taps, currentTarget }: { detail: number; currentTarget: HTMLElement }) => {
    // The second tap of a double tap was meant for what stood here before. A key was not.
    if (off && !item.opens || item.off !== undefined || decides && taps > 1) return;
    const early = taps > 0 ? list.current?.dataset["moved"] !== undefined : blind.current && performance.now() - came.current < SETTLES;
    const why = !decides ? undefined : early ? "changed" : taps > 0 ? missOf(currentTarget) : undefined;
    miss(why);
    if (!why) onPick(item);
  };
  const draw = (item: Found) => (
    <Autocomplete.Item key={item.id} value={item} aria-disabled={off && !item.opens || item.off !== undefined || undefined} aria-current={item.on || undefined} className={cn(row, (off && !item.opens || item.off !== undefined) && "text-muted-foreground", item.off !== undefined && "items-start")} onClick={(event) => pick(item, event)}>
      {item.icon}
      {item.before}{item.before && " "}
      <span className="grid min-w-0 grid-cols-[minmax(0,1fr)]"><OneLine text={item.label} />{item.off && <> <span className="text-sm wrap-anywhere"><Inert text={item.off} /></span></>}</span>{" "}
      {item.detail && <span className="ml-auto max-w-2/5 min-w-0 shrink-0 pl-2 text-sm text-muted-foreground">{item.detail}</span>}
      {item.shortcut && <kbd className="ml-auto pl-4 font-sans text-xs text-muted-foreground">{item.shortcut}</kbd>}
      {item.on && <Check className={item.detail ? "" : "ml-auto"} />}
    </Autocomplete.Item>
  );
  return (
    <Autocomplete.Root
      items={items} mode="none" value={query} inline open autoHighlight={decides && !ahead ? true : "always"} keepHighlight
      // Picking a row would write its name here.
      onValueChange={(next, { reason }) => {
        if (reason === "item-press") return;
        if (!here) blind.current = true;
        setQuery(next);
      }}
      itemToStringValue={(item: Found) => item.label}
    >
      <div className="flex shrink-0 items-center gap-2.5 border-b border-border pr-2 pl-3.5">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <Autocomplete.Input
          data-slot="command-input"
          // At once, so nothing typed right after opening is lost.
          autoFocus={!decides || !byFinger()}
          aria-label={title}
          placeholder={placeholder}
          onKeyDown={(event) => {
            if (!here && event.key === "ArrowDown") {
              setAhead(true);
              blind.current = true;
            }
            // Enter that is still held down was meant for what opened this. In an empty field a space takes the row as well.
            if (decides && event.repeat && (event.key === "Enter" || event.key === " " && query === "")) { event.preventDefault(); event.preventBaseUIHandler(); }
          }}
          className={cn("w-full border-0 bg-transparent p-0 outline-none placeholder:text-muted-foreground touch:text-field", decides ? "min-h-9 text-base touch:min-h-touch" : "min-h-11 text-lg")}
        />
        {close}
      </div>
      {waits !== undefined && <div className="px-3.5 py-3">{waits}</div>}
      <div role="status">{here && found.length === 0 && <div className={cn("px-3.5 text-muted-foreground", decides ? "py-3" : "py-6 text-center")}>{empty}</div>}</div>
      <Autocomplete.List ref={list} aria-label="Results" data-slot="command-list" className="contents">
        {found.length > 0 && (
          <div className={cn("scroll-py-1 overflow-y-auto overscroll-contain p-1", decides ? "min-h-11" : "min-h-0")}>
            {found.map((group, i) => (
              <Autocomplete.Group key={group.label ?? ""} items={group.items}>
                {group.label !== undefined ? <Autocomplete.GroupLabel className={heading}>{group.label}</Autocomplete.GroupLabel> : i > 0 && <div className={line} />}
                {group.items.map(draw)}
              </Autocomplete.Group>
            ))}
          </div>
        )}
        {/* Always in sight, however many there are above. Where even that does not fit with the text below, the menu itself scrolls. */}
        {last && here && <Autocomplete.Group items={last} className={cn("shrink-0 p-1", found.length > 0 && "border-t border-border")}>{last.map(draw)}</Autocomplete.Group>}
      </Autocomplete.List>
      {missed && <p role="status" className="shrink-0 border-t border-border px-3.5 py-2.5 text-sm">{missed === "changed" ? "The list had just moved, so nothing was sent." : UNCLEAR}</p>}
      {foot && <div className="grid shrink-0 grid-cols-[minmax(0,1fr)] gap-2 border-t border-border px-3.5 py-2.5 text-sm">{foot}</div>}
    </Autocomplete.Root>
  );
}

/** The search inside of a `SearchMenu`. */
export const SearchRows = (of: Searching & Omit<InMenu, "close" | "decides">) => (
  <Inside {...of} decides close={<PopoverClose render={<Button variant="ghost" size="icon" aria-label="Close" />}><Close /></PopoverClose>} />
);

/**
 * A choice from a list that can be long, on the button that asks for it. `children` is a `SearchRows`, and what one began to read
 * there begins anew each time it opens. The focus goes back to `button`.
 */
export function SearchMenu({ open, onOpenChange, title, button, align = "start", finalFocus, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; button: RefObject<HTMLElement | null>; align?: "start" | "end";
  finalFocus?: () => HTMLElement | null; children: () => ReactNode;
}) {
  const [{ was, round }, setRound] = useState({ was: open, round: 0 });
  if (was !== open) setRound({ was: open, round: round + (open ? 1 : 0) });
  return (
    <Popover open={open} onOpenChange={onOpenChange} modal>
      <PopoverContent align={align} anchor={button} aria-label={title} finalFocus={finalFocus ?? button}
        first={() => (byFinger() ? null : document.querySelector<HTMLElement>("[data-slot=popover-content] [data-slot=command-input]"))}
        className="flex max-h-[min(26rem,var(--available-height))] w-96 flex-col">
        <Fragment key={round}>{children()}</Fragment>
      </PopoverContent>
    </Popover>
  );
}
