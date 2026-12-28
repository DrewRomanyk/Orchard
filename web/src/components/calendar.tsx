import { useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { cn } from "cn";
import { dayName, monthName, weekday } from "../ui/words.ts";
import { ArrowLeft, ArrowRight } from "./icons.tsx";
import { Button } from "./button.tsx";

const midnight = (at: Date, days = 0) => new Date(at.getFullYear(), at.getMonth(), at.getDate() + days);
const monthOf = (at: Date, more = 0) => new Date(at.getFullYear(), at.getMonth() + more, 1);
const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** So many days each key moves. */
const KEYS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/** The days of one month to choose one from, between `first` and `last`. Without a `value` none is chosen yet. The week begins on Monday, as "Next week" does. The arrow keys move through the days. */
export function Calendar({ value, first, last, onChange }: { value?: Date | undefined; first: Date; last: Date; onChange: (day: Date) => void }) {
  const [month, show] = useState(() => monthOf(value ?? first));
  const [at, move] = useState(value ?? first);
  const box = useRef<HTMLDivElement>(null);
  const [from, to] = [midnight(first), midnight(last)];
  const begins = midnight(month, -((month.getDay() + 6) % 7));
  const weeks = Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, day) => midnight(begins, week * 7 + day)));
  const inside = (day: Date) => day.getMonth() === month.getMonth();
  const may = (day: Date) => day >= from && day <= to;
  // One of them can be reached with Tab: where the keys are, else the first that can be chosen.
  const stop = weeks.flat().filter((day) => inside(day) && may(day));
  const tab = stop.find((day) => same(day, at)) ?? stop.find((day) => value && same(day, value)) ?? stop[0];
  const turn = (by: number) => show(monthOf(month, by));
  const press = (event: KeyboardEvent, day: Date) => {
    const days = KEYS[event.key];
    if (days === undefined) return;
    event.preventDefault();
    const next = midnight(day, days);
    if (!may(next)) return;
    // At once, or the next press of a key held down would still come from the day before.
    flushSync(() => {
      move(next);
      show(monthOf(next));
    });
    box.current?.querySelector<HTMLElement>("[data-day][tabindex='0']")?.focus();
  };
  const name = monthName(month);
  return (
    <div ref={box} role="group" aria-label={name} className="grid gap-1">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="icon" aria-label="The month before" disabled={month <= from} focusableWhenDisabled onClick={() => turn(-1)}><ArrowLeft /></Button>
        <p aria-live="polite" className="text-sm font-semibold">{name}</p>
        <Button variant="ghost" size="icon" aria-label="The next month" disabled={monthOf(month, 1) > to} focusableWhenDisabled onClick={() => turn(1)}><ArrowRight /></Button>
      </div>
      <div aria-hidden="true" className="grid grid-cols-7 text-center text-xs text-muted-foreground">{weeks[0]!.map((day) => <span key={day.getDay()}>{weekday(day)}</span>)}</div>
      {/* Always six weeks, so that nothing below moves with the month. */}
      <div className="grid grid-cols-7">
        {weeks.flat().map((day) => (inside(day) ? (
          <button key={day.getTime()} type="button" data-day tabIndex={tab && same(day, tab) ? 0 : -1} disabled={!may(day)} aria-pressed={value !== undefined && same(day, value)}
            aria-label={dayName(day)}
            className={cn("grid min-h-8 cursor-pointer place-items-center rounded-md text-sm hover:bg-hover disabled:cursor-default disabled:text-muted-foreground disabled:opacity-60 disabled:hover:bg-transparent touch:min-h-touch", "aria-pressed:bg-primary aria-pressed:font-semibold aria-pressed:text-primary-foreground")}
            onClick={() => { move(day); onChange(day); }} onKeyDown={(event) => press(event, day)}>{day.getDate()}</button>
        ) : <span key={day.getTime()} className="min-h-8 touch:min-h-touch" />))}
      </div>
    </div>
  );
}
