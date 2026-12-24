import { useEffect, useRef, type RefObject } from "react";
import { useHost } from "./use.ts";

/** How long a button that the page moved takes no tap, in milliseconds. A finger on its way arrives by then. */
const SETTLES = 500;
/** Less than this, in pixels, puts no other button under a finger. */
const NEAR = 8;

/** Where a button stands: on the screen, and in what scrolls around it. */
interface Stand { x: number; y: number; left: number; top: number }

function standOf(el: HTMLElement): Stand | undefined {
  const { x, y, width } = el.getBoundingClientRect();
  if (!width) return undefined;
  let [left, top] = [x, y];
  for (let around = el.parentElement; around; around = around.parentElement) {
    left += around.scrollLeft;
    top += around.scrollTop;
  }
  return { x, y, left, top };
}

/** Scrolling changes only where it is on the screen. What the browser scrolls to keep the view still changes only the other. */
const hasMoved = (was: Stand, now: Stand) =>
  Math.hypot(was.x - now.x, was.y - now.y) > NEAR && Math.hypot(was.left - now.left, was.top - now.top) > NEAR;

/** Whether the owner's own tap or key is being handled. What follows from it at once is no surprise. */
let owns = false;
const own = () => {
  if (owns) return;
  owns = true;
  setTimeout(() => (owns = false));
};

/**
 * Says whether the page moved this button by itself a moment ago, so that a tap may have been aimed
 * at what stood there before. All that moves it by itself comes from the Host. So it looks only when
 * something came: once before that is drawn, and once after.
 */
export function useMoved(button: RefObject<HTMLElement | null>): () => boolean {
  const host = useHost();
  const before = useRef<Stand>(undefined);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  const look = useRef(() => {
    const [was, el] = [before.current, button.current];
    before.current = undefined;
    const now = was && el && standOf(el);
    if (!now || !hasMoved(was, now)) return;
    // It stands at the button itself, so that nothing is drawn again for it, and the tests can wait as a person does.
    el.dataset.moved = "";
    clearTimeout(rest.current);
    rest.current = setTimeout(() => delete el.dataset.moved, SETTLES);
  });
  useEffect(() => {
    // One listener for all buttons: adding the same one again does nothing.
    for (const kind of ["click", "keydown", "input"]) addEventListener(kind, own, true);
    let frame = 0;
    const leave = host.subscribe(() => {
      if (owns || before.current || !button.current) return;
      before.current = standOf(button.current);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(look.current);
    });
    return () => {
      leave();
      cancelAnimationFrame(frame);
    };
  }, [host, button]);
  return () => {
    look.current(); // The tap can come before the next frame.
    return button.current?.dataset.moved !== undefined;
  };
}
