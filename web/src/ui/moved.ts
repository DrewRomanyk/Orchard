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

/**
 * Whether this button came a moment ago, or does something else or for somebody else since then. A key asks only this: it is
 * aimed at no place, but nobody has read yet who gets the words now.
 */
export function isNew(button: HTMLElement): boolean {
  looks.get(button)?.(); // The key can come before the next frame.
  return button.dataset.new !== undefined;
}
const looks = new WeakMap<HTMLElement, () => void>();

type Rest = Partial<Record<"moved" | "new", ReturnType<typeof setTimeout>>>;
/**
 * It stands at the button itself, so that nothing is drawn again for it, and the tests can wait as a person does. One that is
 * new takes no tap either. Each has its own time, or a new one that moves again and again would never take a key.
 */
const rests = (el: HTMLElement, rest: Rest, isNew: boolean) => {
  for (const what of isNew ? ["moved", "new"] as const : ["moved"] as const) {
    clearTimeout(rest[what]);
    el.dataset[what] = "";
    rest[what] = setTimeout(() => delete el.dataset[what], SETTLES);
  }
};

/**
 * Says whether the page moved this button by itself a moment ago, put it in the place of another one or let
 * it do something else, so that a tap may have been aimed at what stood there before. All of that comes from
 * the Host. So it looks only when something came: once before that is drawn, and once after. In the bar at the bottom a
 * button stands over the page, so one that comes there covers what the owner may have aimed at. So does Stop, which comes beside Send where the owner writes.
 * `who` is whom a tap reaches, if the button does not say it itself. Another one makes it new.
 */
export function useMoved(button: RefObject<HTMLElement | null>, who?: string): () => boolean {
  const host = useHost();
  const before = useRef<Stand>(undefined);
  const rest = useRef<Rest>({});
  const reaches = useRef(who);
  const look = useRef(() => {
    const [was, el] = [before.current, button.current];
    before.current = undefined;
    const now = was && el && standOf(el);
    if (!now) return;
    // In the bar at the bottom a button can also stay where it is and do something else from now on.
    const isOther = was.says !== now.says;
    if (!isOther && !hasMoved(was, now)) return;
    rests(el, rest.current, isOther);
  });
  useLayoutEffect(() => {
    if (reaches.current !== who && !owns && button.current) rests(button.current, rest.current, true);
    reaches.current = who;
  }, [who, button]);
  useLayoutEffect(() => {
    if (button.current) looks.set(button.current, look.current);
    if (!owns && button.current && (performance.now() - went < SETTLES || button.current.closest("[data-slot=decide], [data-slot=words]"))) rests(button.current, rest.current, true);
    return goes;
  }, [button]);
  useEffect(() => {
    // One listener for all buttons: adding the same one again does nothing.
    for (const kind of ["click", "keydown", "input"]) addEventListener(kind, own, true);
    let frame = 0;
    const leave = host.subscribe((isNews) => {
      // News can come between a key and the end of its time, and nobody called that.
      if (isNews) owns = false;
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
