import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { same } from "./shown.ts";
import { useDraft, VoiceContext, type Change } from "./use.ts";

// What every form needs, so that none of them loses or doubles what the owner writes.

/**
 * The fields of a form. They are locked while it is sent, and for something new also while nobody
 * knows whether it arrived: another text would be created as a second one.
 */
export function Fields({ change, unsure = false, className, children }: { change: Change; unsure?: boolean; className?: string; children: ReactNode }) {
  return <fieldset className={cn("grid grid-cols-[minmax(0,1fr)] gap-5", className)} disabled={change.busy || unsure}>{children}</fieldset>;
}

/** Why a day cannot be sent. */
export const HALF_A_DAY = "Finish the day or clear it.";

/**
 * A day, or none. The browser gives no value for one that is typed by halves, just as for none, so
 * `half` says it. The field holds its own text meanwhile, because React would clear it.
 */
export function Day({ ids, value, set, half }: { ids: { id: string; "aria-describedby"?: string }; value: string; set: (day: string) => void; half: (yes: boolean) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const own = useRef(value);
  useEffect(() => {
    if (value === own.current) return;
    own.current = value;
    field.current!.value = value;
    half(false);
  }, [value, half]);
  // Drawn again, it holds the last whole day.
  useEffect(() => () => half(false), [half]);
  const look = () => {
    const { value: now, validity } = field.current!;
    half(validity.badInput);
    if (validity.badInput || now === own.current) return;
    own.current = now;
    set(now);
  };
  // No event of its own tells that a part of an empty day was typed.
  return <input {...ids} ref={field} type="date" defaultValue={value} onInput={look} onKeyUp={look} onBlur={look} />;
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
