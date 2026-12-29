/** Whoever slides further than this, in pixels, changed their mind. */
const SLIPS = 8;
/** What opens and closes a section. */
const HEADING = "summary, [data-slot=collapsible-trigger]";
/** What takes a tap itself. */
const TAKES = "a[href], button, summary, input, select, textarea, label, iframe, [role^=menuitem], [role=option], [role=tab]";

const at = (x: number, y: number, what: string) => document.elementFromPoint(x, y)?.closest(what);
/** Neither hidden, nor out of the window, nor behind something that came over the page. Some of it is enough, because it is often pushed over the edge. */
const isSeen = (el: Element) => {
  const { x, y, width, height } = el.getBoundingClientRect();
  return [1, height / 2, height - 1].some((down) => el.contains(document.elementFromPoint(x + width / 2, y + down)));
};

/**
 * The page can move the heading of a section between the moment the owner presses it and the one they let go, for example
 * because something above it grows. The browser then gives the tap to whatever is there now, or to the box around both, and the section
 * stayed as it was. The tap belongs to the heading that was pressed, unless something is there that takes a tap itself. If that
 * is the frame of a panel, the page does not even hear that the mouse was let go.
 */
export function followSections(): void {
  let pressed: { heading: HTMLElement; x: number; y: number } | undefined;
  addEventListener("pointerdown", ({ target, clientX: x, clientY: y }) => {
    const heading = target instanceof Element ? target.closest<HTMLElement>(TAKES) : null;
    pressed = heading?.matches(HEADING) ? { heading, x, y } : undefined;
  }, true);
  addEventListener("click", ({ target, clientX: x, clientY: y }) => {
    const was = pressed;
    pressed = undefined;
    // One that the browser gives to the heading opens the section by itself, wherever the heading is by now.
    if (!was || was.heading.contains(target as Node) || Math.hypot(x - was.x, y - was.y) > SLIPS) return;
    // Of a mouse the click only names the box around both places.
    if (!at(x, y, TAKES) && isSeen(was.heading)) was.heading.click();
  });
}
