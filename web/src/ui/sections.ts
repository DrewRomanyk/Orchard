/** Whoever slides further than this, in pixels, changed their mind. */
const SLIPS = 8;
/** What takes a tap itself. */
const TAKES = "a[href], button, summary, input, select, textarea, label, iframe, [role^=menuitem], [role=option], [role=tab]";

/**
 * The page can move the heading of a section between the moment the owner presses it and the one they let go, for example
 * because something above it grows. The browser then gives the tap to whatever is there now, or to the box around both, and the section
 * stayed as it was. The tap belongs to the heading that was pressed, unless something is there that takes a tap itself. If that
 * is the frame of a panel, the page does not even hear that the mouse was let go.
 */
export function followSections(): void {
  let pressed: { heading: HTMLElement; x: number; y: number } | undefined;
  addEventListener("pointerdown", ({ target, button, clientX: x, clientY: y }) => {
    const heading = target instanceof Element ? target.closest<HTMLElement>(TAKES) : null;
    pressed = button === 0 && heading?.localName === "summary" ? { heading, x, y } : undefined;
  }, true);
  addEventListener("click", ({ detail, isTrusted, clientX: x, clientY: y }) => {
    // A key gives a click without a place.
    if (!detail || !isTrusted) return;
    const was = pressed;
    pressed = undefined;
    if (!was?.heading.isConnected || Math.hypot(x - was.x, y - was.y) > SLIPS) return;
    // Of a mouse the click only names the box around both places.
    if (!document.elementFromPoint(x, y)?.closest(TAKES)) was.heading.click();
  });
}
