import type { ReactNode } from "react";
import { cn } from "cn";

/** The mark in a radio button or a checkbox. With forced colors it takes the system's own color, or it could not be seen. */
const MARK = "m-0 grid size-4.5 shrink-0 cursor-[inherit] appearance-none place-content-center border-[1.5px] border-foreground bg-background before:hidden before:size-2.5 before:bg-foreground before:content-[''] checked:before:block disabled:opacity-50 forced-colors:before:bg-[SelectedItem]";

const CARDS = "grid grid-cols-[minmax(0,1fr)] max-w-184 gap-2 [&_label]:rounded-md [&_label]:border [&_label]:border-border [&_label]:px-4 [&_label]:py-3.25 [&_label:has(:checked)]:border-primary [&_label:has(:checked)]:bg-hover";

/** The frame around choices of which one holds. Put it into a fieldset, whose legend is the question. `cards` is for the one question of a page. */
export function Choices({ className, cards = false, children }: { className?: string; cards?: boolean; children: ReactNode }) {
  return <ul className={cn("w-full list-none", cards ? CARDS : "divide-y divide-border overflow-clip rounded-md border border-border", className)}>{children}</ul>;
}

/**
 * One choice with what it means. It is the browser's own radio button, as in the segmented control. One
 * that cannot be chosen stays in the list, so that its reason can be read. `below` is what one looks at once it is chosen. A
 * tap there chooses nothing.
 */
export function Choice({ group, checked, disabled = false, onChoose, title, children, below }: {
  group: string; checked: boolean; disabled?: boolean; onChoose: () => void; title: ReactNode; children?: ReactNode; below?: ReactNode;
}) {
  return (
    <li>
      <label className="flex min-h-touch cursor-pointer gap-3 px-3 py-2.25 font-normal hover:bg-hover has-checked:bg-accent has-disabled:cursor-not-allowed has-disabled:bg-transparent has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring">
        <input type="radio" name={group} checked={checked} disabled={disabled} onChange={onChoose} className={`${MARK} mt-0.25 rounded-full before:rounded-full focus-visible:outline-none`} />
        <span className="min-w-0">
          <span className="block font-semibold">{title}</span>
          {children && <span className={cn("block text-sm text-muted-foreground", checked && "text-foreground")}>{children}</span>}
        </span>
      </label>
      {checked && below && <div className="border-t border-border p-3">{below}</div>}
    </li>
  );
}

/** The same mark for a checkbox whose tap needs the Host's answer before it changes. */
export function TickMark({ checked }: { checked: boolean }) {
  return <span aria-hidden="true" data-checked={checked} className={`${MARK} rounded-sm before:rounded-[2px] data-[checked=true]:before:block`} />;
}

/** One thing to confirm. `about` is the ID of what says more about it. */
export function Tick({ checked, disabled = false, about, onTick, children }: { checked: boolean; disabled?: boolean; about?: string; onTick: (yes: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex min-h-touch cursor-pointer items-center gap-3 font-semibold has-disabled:cursor-not-allowed has-disabled:text-muted-foreground">
      <input type="checkbox" checked={checked} disabled={disabled} aria-describedby={about} onChange={(e) => onTick(e.target.checked)} className={`${MARK} rounded-sm before:rounded-[2px]`} />
      <span className="min-w-0">{children}</span>
    </label>
  );
}
