import { useEffect, useLayoutEffect, useRef } from "react";
import type { Host } from "../api/host.ts";

// What the owner taps may move the focus. What comes by itself, such as a page or an answer, asks here first.

/** Whether somebody types into this. */
export const isField = (one: Element | null): one is HTMLElement =>
  one instanceof HTMLTextAreaElement || one instanceof HTMLSelectElement || (one instanceof HTMLInputElement && !["radio", "checkbox", "button"].includes(one.type)) || (one instanceof HTMLElement && one.isContentEditable);

/** What lies on top of the page and has the keyboard. One that is closing does not count any more. */
const onTop = (): Element | undefined => [...document.querySelectorAll("[role=dialog][data-open], [role=menu][data-open]")].at(-1);

/** Whether the owner writes in another field by now than the one they were in. */
export const writesElsewhere = (from?: Element | null): boolean => document.activeElement !== from && isField(document.activeElement);

let missed: HTMLElement | undefined;

/** Gives the focus to something that came by itself, unless the owner is in something above it. */
export function arrive(el: HTMLElement | null | undefined, options: FocusOptions = { preventScroll: true }): void {
  if (!el) return;
  const top = onTop();
  missed = top && !top.contains(el) ? el : undefined;
  if (!missed) el.focus(options);
}

/** Where the focus goes once nothing lies above the page and the place that had it is gone: to what came meanwhile, or to the title. */
export const instead = (): HTMLElement | null => came() ?? title();

const title = () => document.querySelector<HTMLElement>("#main h1");

/** What came while something lay above the page. If it went again, the title says where the owner is now. */
export const came = (): HTMLElement | null => (missed && !missed.isConnected ? title() : missed ?? null);

/** Belongs into everything that lies above the page. What had the focus before can be gone when it closes, and nothing would have it then. */
export function LeavesFocus(): null {
  useEffect(() => () => void setTimeout(() => {
    // Also not before one that is still closing has gone, because it decides itself where the focus goes.
    if (document.querySelector("[role=dialog], [role=menu]")) return;
    if (document.activeElement === document.body) instead()?.focus({ preventScroll: true });
    missed = undefined;
  }), []);
  return null;
}

/** A field, named so that it is found again on a page that was drawn anew. */
interface Spot { name: string; nth: number; from: number | null; to: number | null }

const nameOf = (field: Element) => (field as HTMLInputElement).labels?.[0]?.textContent ?? field.getAttribute("aria-label") ?? "";
const alike = (name: string) => [...document.querySelectorAll<HTMLElement>("#main :is(input, textarea, select)")].filter((one) => isField(one) && nameOf(one) === name);

function spot(): Spot | undefined {
  const field = document.activeElement;
  if (!isField(field)) return undefined;
  const name = nameOf(field), nth = alike(name).indexOf(field);
  const { selectionStart: from = null, selectionEnd: to = null } = field as HTMLInputElement;
  return nth < 0 ? undefined : { name, nth, from, to };
}

let left: Spot | undefined;

/**
 * A new session draws the whole page anew, also while the owner writes. Their words are kept, and this brings them back
 * into the field, unless they went somewhere else before it was there.
 */
export function useSameField(host: Host): void {
  const was = useRef<Spot>(undefined);
  useLayoutEffect(() => {
    was.current = left;
    return () => {
      left = spot();
      // Only for the page that takes the place of this one at once, and not after signing in again.
      queueMicrotask(() => (left = undefined));
    };
  }, []);
  // After the effects of the page, so after its title took the focus.
  useEffect(() => {
    const spot = was.current;
    was.current = undefined;
    if (!spot) return undefined;
    let over = false;
    void (async () => {
      do {
        // What takes the focus by itself, as the title does, cannot be reached with the keyboard.
        if (over || onTop() || (document.activeElement as HTMLElement).tabIndex >= 0) return;
        const field = alike(spot.name)[spot.nth];
        if (!field) continue;
        field.focus();
        if (spot.from !== null) (field as HTMLInputElement).setSelectionRange(spot.from, spot.to);
        return;
      } while (await host.nextArrived());
    })();
    return () => { over = true; };
  }, [host]);
}
