import { Button } from "../components/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { ChevronDown } from "../components/icons.tsx";
import { plain } from "../text/inert.ts";
import { OneLine } from "../text/Text.tsx";

/** One thing a list can be narrowed to. */
export interface Option<T extends string> {
  value: T;
  /** As the Host gave it. */
  name: string;
  /** What tells it from another one of the same name. */
  detail?: string;
}

/**
 * Narrows a list to one of several things, or to none. The browser's own list cannot show a `detail`. Base UI's
 * select can, but it leaves a hidden field with a style of its own on the page, and no page here has one.
 */
export function Choice<T extends string>({ label, all, options, value, onChange }: {
  label: string;
  /** What is chosen while nothing is. The button has only its label then. */
  all: string;
  options: Option<T>[];
  value: T | undefined;
  onChange: (value: T | undefined) => void;
}) {
  const now = options.find((one) => one.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`${label}: ${plain([now?.name ?? all, ...(now?.detail ? [now.detail] : [])].join(", "))}`} render={<Button variant="ghost" className="max-w-full min-w-0 shrink text-muted-foreground sm:max-w-64" />}>
        <Shown name={now?.name ?? label} /><ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-w-[min(24rem,calc(100vw-1rem))]">
        <DropdownMenuRadioGroup value={value ?? null} onValueChange={(next: T | null) => onChange(next ?? undefined)}>
          <DropdownMenuRadioItem value={null}>{all}</DropdownMenuRadioItem>
          {options.map((one) => <DropdownMenuRadioItem key={one.value} value={one.value}><Shown {...one} /></DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const Shown = ({ name, detail }: { name: string; detail?: string }) => (
  <span className="grid min-w-0 grid-cols-[minmax(0,1fr)]"><OneLine text={name} />{detail && <> <OneLine text={detail} className="text-sm text-muted-foreground" /></>}</span>
);
