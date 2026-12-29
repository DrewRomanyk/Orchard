/** Whoever slides further than this, in pixels, changed their mind. */
const SLIPS = 8;
/** What opens and closes a section. */
const HEADING = "summary, [data-slot=collapsible-trigger]";
/** What takes a tap itself. */
const TAKES = "a[href], button, summary, input, select, textarea, label, iframe, [role^=menuitem], [role=option], [role=tab]";

/** A click comes right after the press that it is for, in milliseconds. A press can also end without one, such as that of the right button. */
const COMES = 500;

/** While a heading is pressed, no panel hears of it: see `data-heading-pressed` in styles.css. */
const holds = (is: boolean) => document.documentElement.toggleAttribute("data-heading-pressed", is);
const at = (x: number, y: number, what: string) => document.elementFromPoint(x, y)?.closest(what);
/** Neither hidden, nor out of the window, nor behind something that came over the page. Some of it is enough, because it is often pushed over the edge. */
const isSeen = (el: Element) => {
  const { x, y, width, height } = el.getBoundingClientRect();
  return [1, height - 1].some((down) => el.contains(document.elementFromPoint(x + width / 2, y + down)));
};

/**
 * The page can move the heading of a section between the moment the owner presses it and the one they let go, for example
 * because something above it grows. The browser then gives the tap to whatever is there now, or to the box around both, and the section
 * stayed as it was. The tap belongs to the heading that was pressed, unless something is there that takes a tap itself. A panel above can
 * also grow until it lies there. Its frame is a page elsewhere, and this one would never hear that the mouse was let go. So while a
 * heading is pressed, every frame lets that through to this page.
 */
export function followSections(): void {
  let pressed: { heading: HTMLElement; x: number; y: number } | undefined;
  let ends: ReturnType<typeof setTimeout>;
  addEventListener("pointerdown", ({ target, clientX: x, clientY: y }) => {
    const heading = target instanceof Element ? target.closest<HTMLElement>(TAKES) : null;
    pressed = heading?.matches(HEADING) ? { heading, x, y } : undefined;
    clearTimeout(ends);
    holds(pressed !== undefined);
  }, true);
  addEventListener("pointerup", () => { ends = setTimeout(holds, COMES, false); }, true);
  addEventListener("pointercancel", () => holds(false), true);
  // It was let go outside of the window.
  addEventListener("pointermove", ({ buttons }) => { if (!buttons) holds(false); }, true);
  addEventListener("click", ({ target, clientX: x, clientY: y }) => {
    const was = pressed;
    pressed = undefined;
    // One that the browser gives to the heading opens the section by itself, wherever the heading is by now.
    if (!was || was.heading.contains(target as Node) || Math.hypot(x - was.x, y - was.y) > SLIPS) return;
    // Of a mouse the click only names the box around both places.
    if (!at(x, y, TAKES) && isSeen(was.heading)) was.heading.click();
  });
  addEventListener("click", () => holds(false));
}
