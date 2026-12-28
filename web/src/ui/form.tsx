import { useContext, useEffect, useState, type ReactNode } from "react";
import { cn } from "cn";
import { Button } from "../components/button.tsx";
import { Calendar } from "../components/calendar.tsx";
import { ChevronDown } from "../components/icons.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../components/popover.tsx";
import { same } from "./shown.ts";
import { focusOn, useDraft, useHost, VoiceContext, type Change } from "./use.ts";
import { dayOf } from "./words.ts";

// What every form needs, so that none of them loses or doubles what the owner writes.

/**
 * The fields of a form. They are locked while it is sent, and for something new also while nobody
 * knows whether it arrived: another text would be created as a second one.
 */
export function Fields({ change, unsure = false, className, children }: { change: Change; unsure?: boolean; className?: string; children: ReactNode }) {
  return <fieldset className={cn("grid grid-cols-[minmax(0,1fr)] gap-5", className)} disabled={change.busy || unsure}>{children}</fieldset>;
}

const dateOf = (day: string) => { const [year = 0, month = 1, date = 1] = day.split("-").map(Number); return new Date(year, month - 1, date); };
const written = (day: Date) => [String(day.getFullYear()), ...[day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, "0"))].join("-");
/** The day that stands there, or today. From it the arrow keys lead to the others. */
const firstDay = () => document.querySelector<HTMLElement>("[data-slot=popover-content] [data-day][tabindex='0']");
/** So far ahead a day can be chosen. */
const YEARS = 10;

/** A day such as 2027-01-30, or none, which is empty. `label` is what the field says. */
export function Day({ ids: { id, ...ids }, label, value, set }: { ids: { id: string; "aria-describedby"?: string }; label: string; value: string; set: (day: string) => void }) {
  const host = useHost();
  const [open, show] = useState(false);
  // What the Host takes for now, in the time zone of this device.
  const now = new Date(host.time() ?? Date.now());
  const says = value ? dayOf(value) : "No day";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Popover open={open} onOpenChange={show}>
        <PopoverTrigger id={id} {...ids} aria-label={`${label}: ${says}`} render={<Button variant="outline" className="min-w-48 justify-between border-input font-normal text-foreground touch:min-h-touch" />}>{says}<ChevronDown /></PopoverTrigger>
        <PopoverContent aria-label={label} fits first={firstDay} className="w-72 p-2"><Calendar value={value ? dateOf(value) : undefined} first={now} last={new Date(now.getFullYear() + YEARS, now.getMonth(), now.getDate())} onChange={(day) => { set(written(day)); show(false); }} /></PopoverContent>
      </Popover>
      {value && <Button variant="ghost" className="touch:min-h-touch" onClick={() => { set(""); focusOn(id); }}>Take the day away</Button>}
    </div>
  );
}

/** What the owner is writing, and what was saved when they began. */
interface Edit<T> { was: T; now: T }

/**
 * The owner changes something that is saved already. `clean` is what would be saved of a text. It is
 * `outdated` if another one was saved since they began: what they wrote stays, and only they can say
 * whether it still fits. If what is saved now is what they wrote, then it `arrived`, also without an
 * answer to their tap, and nothing is left to keep.
 */
export function useEdit<T extends object>(key: string, saved: T, clean: (text: T) => T, change: Change) {
  const [draft, keep] = useDraft<Edit<T>>(key);
  const { troubles } = useContext(VoiceContext);
  const [arrived, arrive] = useState(false);
  const now = draft?.now ?? saved;
  const wanted = clean(now);
  const nothing = same(wanted, saved);
  const moved = draft !== undefined && !same(draft.was, saved);
  const settled = moved && nothing && !change.busy;
  useEffect(() => {
    if (!settled) return;
    keep(undefined);
    arrive(true);
    troubles.set(undefined);
  }, [settled, keep, troubles]);
  const write = (was: T, next: T) => keep(same(was, saved) && same(next, saved) ? undefined : { was, now: next });
  return {
    now, wanted, nothing, arrived, outdated: moved && !nothing,
    /** Whether the owner wrote something that is not saved. */
    written: draft !== undefined && !nothing,
    edit: (part: Partial<T>) => { arrive(false); write(draft?.was ?? saved, { ...now, ...part }); },
    goOn: () => write(saved, now),
    drop: () => keep(undefined),
  };
}
