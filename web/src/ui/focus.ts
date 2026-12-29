import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

// What the owner taps may move the focus. What comes by itself, such as a page or an answer, asks here first.

/** What still fades out above the page. As it goes, it gives the focus back to what opened it. */
const CLOSING = "[role=dialog][data-closed], [role=menu][data-closed]";

/** Whether one sees something above the page fade out, so that a key can be meant for it. A menu of a hidden page never finishes closing, and nobody sees that. */
export const fades = (): boolean => [...document.querySelectorAll(CLOSING)].some((one) => one.checkVisibility());

/** Until what the page was told is drawn. */
export const drawn = () => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done)));

/** Waits until the page has caught up and nothing above it is closing any more. */
export async function closed(): Promise<void> {
  await drawn();
  while (document.querySelector(CLOSING)) {
    await new Promise<void>((gone) => {
      const look = new MutationObserver(() => {
        if (document.querySelector(CLOSING)) return;
        look.disconnect();
        gone();
      });
      look.observe(document, { subtree: true, childList: true, attributeFilter: ["data-closed"] });
    });
    // Only then has it given the focus back.
    await drawn();
  }
}

/** For a menu on its button. A click beside it gives the focus to the box of the page, after the button had it back. A field that got it keeps it. */
export function useFocusBack(): [RefObject<HTMLButtonElement | null>, (open: boolean) => void] {
  const button = useRef<HTMLButtonElement>(null);
  return [button, (open) => {
    const now = document.activeElement;
    if (!open && (now?.id === "main" || now?.contains(button.current))) button.current?.focus({ preventScroll: true });
  }];
}

/** Whether somebody types into this. */
export const isField = (one: Element | null): one is HTMLElement =>
  one instanceof HTMLTextAreaElement || one instanceof HTMLSelectElement || (one instanceof HTMLInputElement && !["radio", "checkbox", "button"].includes(one.type)) || (one instanceof HTMLElement && one.isContentEditable);

/** What lies on top of the page and has the keyboard. One that is closing does not count any more. */
export const onTop = (): Element | undefined => [...document.querySelectorAll("[role=dialog][data-open], [role=menu][data-open]")].at(-1);

/** Whether the owner writes in another field by now than the one they were in. Nobody can see what they do in a panel's frame, so that counts too. */
export const writesElsewhere = (from?: Element | null): boolean => {
  const now = document.activeElement;
  return now !== from && (isField(now) || now instanceof HTMLIFrameElement);
};

/** Whether the keyboard is on a tab. Whoever goes from one to the next stays there, whatever each of them opens. */
export const onTab = (): boolean => document.activeElement?.closest("[role=tablist]") != null;

/** Whether a screen reader says nothing of what comes here, because something above the page hides it. Then `say` has to say it. */
export const isUnheard = (el: Element | null): boolean => el?.closest("[aria-hidden=true]") != null;

/**
 * Safari gives the focus to no button, link or box that is clicked, and takes it from what had it. Everything here that
 * gives the focus back asks what had it, so a click gives it there too.
 * https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/button#clicking_and_focus
 */
export function focusOnClick(): void {
  addEventListener("click", ({ target, isTrusted }) => {
    const one = isTrusted && target instanceof Element && target.closest<HTMLElement>("button, a[href], summary, input");
    // What the tap opened can have the focus by now. Only one that went to nothing, or to a box around, is missing.
    if (one && one !== document.activeElement && document.activeElement?.contains(one)) one.focus({ preventScroll: true, focusVisible: false });
  }, true);
}

let missed: HTMLElement | undefined;

/** Gives the focus to something that came by itself, unless the owner is in something above it. */
export function arrive(el: HTMLElement | null | undefined, options: FocusOptions = { preventScroll: true }): void {
  if (!el) return;
  const top = onTop();
  missed = top && !top.contains(el) ? el : undefined;
  if (!missed) el.focus(options);
}

/**
 * News can draw a field anew while somebody types into it, as when a project gets its first Lead. The new one goes on at the
 * same place in the text before the next key comes: until it has the focus, every letter is lost. At another address it is
 * another field, and a letter that was meant for this one does not go there. So a field for something else, as beside it in the
 * panel, needs an ID of its own.
 */
export function useGoesOnTyping(field: RefObject<HTMLTextAreaElement | null>, hash: string): void {
  useLayoutEffect(() => {
    const now = field.current!, was = lastWrote();
    // In a window that gets narrow it goes in one step and comes in the next. That is before the title of its new place asks.
    if (was?.goesOn && was.id === now.id && was.hash === hash && document.activeElement === document.body) {
      arrive(now);
      if (document.activeElement === now) was.goesOn(now);
    }
    return () => {
      if (document.activeElement !== now) return;
      const { id, selectionStart, selectionEnd, selectionDirection } = now;
      const goesOn = (next: HTMLTextAreaElement) => next.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
      const its = wrote = { id, hash, visit: visit(), goesOn } as NonNullable<typeof wrote>;
      // One that comes back later, as when a worker begins again, finds an owner who does something else by then.
      void drawn().then(() => delete its.goesOn);
      // The new one is there once all of this is drawn. A key is a task of its own, so none comes before that.
      queueMicrotask(() => {
        const next = document.getElementById(id);
        if (!(next instanceof HTMLTextAreaElement) || location.hash !== hash) return;
        next.focus();
        goesOn(next);
      });
    };
  }, [field, hash]);
}

/** The field that went away under the owner's hands, until they go elsewhere. Each step to a page is a visit of its own. */
let wrote: { id: string; hash: string; visit: unknown; goesOn?: (now: HTMLTextAreaElement) => void } | undefined;
const visit = (): unknown => (history.state as { key?: string } | null)?.key;
const lastWrote = () => (wrote?.visit === visit() ? wrote : undefined);

/**
 * For a field that takes the keyboard as it comes. In a window that got narrow the panel takes the place of the page, and
 * whoever wrote on the page did not choose to go on in the panel.
 */
export function arriveToWrite(id: string): void {
  const was = lastWrote();
  if (staysThere() || was && was.id !== id) return;
  arrive(document.getElementById(id));
}

/**
 * Whether what comes by itself leaves the keyboard where it is, because the owner writes beside it, as in the panel of a Lead.
 * Under something that lies above the page it asks `arrive` all the same, which remembers what came. A search that led here
 * is closing, but still has the keyboard.
 */
export const staysThere = (): boolean => !onTop() && writesElsewhere() && !document.activeElement!.closest(CLOSING);

/** Where the focus goes once nothing lies above the page and the place that had it is gone: to what came meanwhile, or to the title. */
export const instead = (): HTMLElement | null => came() ?? title();

/** Where the focus goes from something above the page that led to another page. That page can have taken it for a place of its own. */
export const landed = (): HTMLElement | false | null => (document.activeElement?.closest("#main") ? false : instead());

export const title = (): HTMLElement | null => document.querySelector<HTMLElement>("#main h1");

/** What came while something lay above the page. If nobody can see it by now, the title says where the owner is. */
export const came = (): HTMLElement | null => (missed && !missed.checkVisibility() ? title() : missed ?? null);

/** Rows that went away by themselves with the focus, and whose list finds it a new place in a moment. */
export const placing = new Set<object>();

/** Belongs into everything that lies above the page. What had the focus before can be gone when it closes, and nothing would have it then. */
export function LeavesFocus(): null {
  useEffect(() => () => void setTimeout(() => {
    // Also not before one that is still closing has gone, because it decides itself where the focus goes.
    if (document.querySelector("[role=dialog], [role=menu]")) return;
    // Safari runs this a fifth of a second late. The row that got the focus back can have gone by then.
    if (document.activeElement === document.body && !placing.size) instead()?.focus({ preventScroll: true });
    missed = undefined;
  }), []);
  return null;
}
