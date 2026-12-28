import { useState, type ComponentProps } from "react";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { cn } from "cn";
import { OneLine } from "../text/Text.tsx";
import { Input } from "./input.tsx";
import { popup, row } from "./popup.ts";

/** So many rows are drawn. Whoever types narrows them down. */
const MOST = 100;

/**
 * One line of text with a list of what is there to choose from. The list helps and decides nothing: a name that it does not
 * have can be typed too. Right after it opens it shows all of them, and once somebody types, those that fit.
 */
export function Suggest({ all, value, onChange, called, className, ...props }: Omit<ComponentProps<typeof Input>, "value" | "onChange" | "list"> & {
  all: string[]; value: string; onChange: (next: string) => void;
  /** What the list is of, for whoever cannot see it. */
  called: string;
}) {
  const [typed, type] = useState(false);
  const [open, setOpen] = useState(false);
  const word = value.trim().toLowerCase();
  const fits = typed && word ? all.filter((one) => one.toLowerCase().includes(word)) : all;
  // While the list is open, Base UI hides the rest of the page from a screen reader. So it only is with something to choose.
  const helps = fits.length > 1 || (fits.length === 1 && fits[0] !== value);
  // For good, or it would open again by itself once something fits, wherever the owner is by then.
  if (open && !helps) setOpen(false);
  return (
    <Autocomplete.Root items={fits.slice(0, MOST)} mode="none" value={value} openOnInputClick
      open={open && helps}
      onOpenChange={(next, { reason }) => {
        if (next && reason !== "input-change") type(false);
        setOpen(next);
      }}
      onValueChange={(next, { reason }) => {
        // Escape closes the list. Base UI would empty the field with the next one, and here that is a setting.
        if (reason === "escape-key") return;
        type(reason !== "item-press");
        onChange(next);
      }}>
      <Autocomplete.Input render={<Input spellCheck={false} autoCapitalize="none" autoCorrect="off" className={className} {...props} />} />
      <Autocomplete.Portal>
        <Autocomplete.Positioner className="isolate z-50 outline-none" align="start" sideOffset={4} collisionPadding={8}>
          <Autocomplete.Popup className={cn(popup, "w-(--anchor-width) max-w-(--available-width) empty:hidden data-empty:hidden")}>
            <Autocomplete.List aria-label={called} className="max-h-[min(16rem,var(--available-height))] scroll-py-1 overflow-y-auto p-1">
              {(one: string) => <Autocomplete.Item key={one} value={one} className={row}><OneLine text={one} /></Autocomplete.Item>}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}
