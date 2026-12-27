import { useId, type ReactNode } from "react";
import { cn } from "cn";

/**
 * A few choices side by side, of which one holds. shadcn/ui has it as a toggle group, where one can also
 * choose nothing. These are the browser's own radio buttons: the arrow keys move, a screen reader says
 * "1 of 3", and they add nothing to the size of the page. Base UI's bring 60 kB of form handling.
 * With forced colors every border and background would be the same, so the chosen one takes the
 * system's own. The browser would also paint a plate behind its words, on which they cannot be read.
 */
export function Segmented<T extends string>({ className, options, value, onValueChange, ...names }: {
  className?: string;
  options: Partial<Record<T, ReactNode>>;
  value: T;
  onValueChange: (value: T) => void;
} & ({ "aria-label": string } | { "aria-labelledby": string; "aria-describedby"?: string })) {
  const group = useId();
  return (
    <div role="radiogroup" data-slot="segmented" className={cn("inline-flex max-w-full flex-wrap rounded-md bg-muted p-0.5", className)} {...names}>
      {(Object.keys(options) as T[]).map((key) => (
        <label
          key={key}
          className="relative inline-flex min-h-7.5 max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-sm border border-transparent px-2.75 py-0.5 text-sm font-semibold wrap-anywhere text-muted-foreground transition-colors duration-100 select-none hover:text-foreground has-checked:border-input has-checked:bg-background has-checked:text-foreground forced-colors:has-checked:forced-color-adjust-none forced-colors:has-checked:border-[SelectedItem] forced-colors:has-checked:bg-[SelectedItem] forced-colors:has-checked:text-[SelectedItemText] has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-ring forced-colors:has-focus-visible:outline-[CanvasText] touch:min-h-touch"
        >
          <input type="radio" name={group} value={key} checked={key === value} onChange={() => onValueChange(key)} className="absolute inset-0 m-0 size-full cursor-pointer appearance-none rounded-sm border-0 bg-transparent outline-none before:hidden" />
          {options[key]}
        </label>
      ))}
    </div>
  );
}
