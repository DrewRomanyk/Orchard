import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useHost } from "./use.ts";

/** How long a button that the page moved takes no tap, in milliseconds. A finger on its way arrives by then. */
const SETTLES = 500;
/** Less than this, in pixels, puts no other button under a finger. */
const NEAR = 8;

/** Where a button stands, on the screen and in what scrolls around it, and what it says. */
interface Stand { x: number; y: number; left: number; top: number; says: string | null }

function standOf(el: HTMLElement): Stand | undefined {
  const { x, y, width } = el.getBoundingClientRect();
  if (!width) return undefined;
  let [left, top] = [x, y];
  for (let around = el.parentElement; around; around = around.parentElement) {
    left += around.scrollLeft;
    top += around.scrollTop;
  }
  return { x, y, left, top, says: el.textContent };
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

/** When the last button went without a tap of the owner. Another one can come in its place. */
let went = -Infinity;

/** For whatever holds buttons and goes as one, such as the bar at the bottom. Call it while the page draws that. */
export const goes = () => { if (!owns) went = performance.now(); };

const NEW = "new";
/**
 * Whether this button came a moment ago or does something else since then. A key asks only this: it is aimed at no place, but
 * nobody has read yet who gets the words now.
 */
export function isNew(button: HTMLElement): boolean {
  looks.get(button)?.(); // The key can come before the next frame.
  return button.dataset.moved === NEW;
}
const looks = new WeakMap<HTMLElement, () => void>();

/** It stands at the button itself, so that nothing is drawn again for it, and the tests can wait as a person does. */
const rests = (el: HTMLElement, isNew: boolean) => {
  if (isNew) el.dataset.moved = NEW;
  else el.dataset.moved ??= "";
  return setTimeout(() => delete el.dataset.moved, SETTLES);
};

/**
 * Says whether the page moved this button by itself a moment ago, put it in the place of another one or let
 * it do something else, so that a tap may have been aimed at what stood there before. All of that comes from
 * the Host. So it looks only when something came: once before that is drawn, and once after. In the bar at the bottom a
 * button stands over the page, so one that comes there covers what the owner may have aimed at. So does Stop, which comes beside Send where the owner writes.
 */
export function useMoved(button: RefObject<HTMLElement | null>): () => boolean {
  const host = useHost();
  const before = useRef<Stand>(undefined);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  const look = useRef(() => {
    const [was, el] = [before.current, button.current];
    before.current = undefined;
    const now = was && el && standOf(el);
    if (!now) return;
    // In the bar at the bottom a button can also stay where it is and do something else from now on.
    const isOther = was.says !== now.says;
    if (!isOther && !hasMoved(was, now)) return;
    clearTimeout(rest.current);
    rest.current = rests(el, isOther);
  });
  useLayoutEffect(() => {
    if (button.current) looks.set(button.current, look.current);
    if (!owns && button.current && (performance.now() - went < SETTLES || button.current.closest("[data-slot=decide], [data-slot=words]"))) rest.current = rests(button.current, true);
    return goes;
  }, [button]);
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
