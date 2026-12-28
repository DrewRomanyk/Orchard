import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { Host } from "../api/host.ts";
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
  // In the bar at the bottom a button can also stay where it is and do something else from now on.
  was.says !== now.says ||
  Math.hypot(was.x - now.x, was.y - now.y) > NEAR && Math.hypot(was.left - now.left, was.top - now.top) > NEAR;

/** Whether the owner's own tap or key is being handled. What follows from it at once is no surprise. It ends as soon as news comes, because then nobody can tell the two apart. */
let owns = false;
const own = () => {
  if (owns) return;
  owns = true;
  setTimeout(() => (owns = false));
};

/** What a finger, the mouse or a key went down on. Without a `button` it was something else. */
interface Press { on: EventTarget | null; button?: HTMLElement; stand?: Stand | undefined; means?: string | undefined; early?: boolean }
interface Presses { finger?: Press; key?: Press }
let down: Presses = {};
/** What the click began with that is handled now. */
let began: Presses = {};

/**
 * Follows every press on the page. A button cannot do that itself: on a touch screen the browser gives the click to
 * whatever is under the finger by its end, also to a button that came there meanwhile and saw no press at all.
 */
export function followPresses(host: Pick<Host, "subscribe">): void {
  for (const kind of ["click", "keydown", "input"]) addEventListener(kind, own, true);
  addEventListener("pointerdown", ({ target }) => { down.finger = { on: target }; }, true);
  addEventListener("pointercancel", () => { delete down.finger; }, true);
  addEventListener("keydown", ({ target, repeat }) => { if (!repeat) down.key = { on: target }; }, true);
  addEventListener("click", () => { [began, down] = [down, {}]; }, true);
  // Before any button hears of it, because this is there first.
  host.subscribe((news) => { if (news) owns = false; });
}

/** When the last button went without a tap of the owner. Another one can come in its place. */
let went = -Infinity;

/** For whatever holds buttons and goes as one, such as the bar at the bottom. Call it while the page draws that. */
export const goes = () => { if (!owns) went = performance.now(); };

/** It stands at the button itself, so that nothing is drawn again for it, and the tests can wait as a person does. */
const rests = (el: HTMLElement) => {
  el.dataset.moved = "";
  return setTimeout(() => delete el.dataset.moved, SETTLES);
};

/**
 * Says whether the page moved this button by itself a moment ago, put it in the place of another one or let
 * it do something else, so that a tap may have been aimed at what stood there before. All of that comes from
 * the Host. So it looks only when something came: once before that is drawn, and once after. In the bar at the bottom a
 * button stands over the page, so one that comes there covers what the owner may have aimed at. So does Stop, which comes beside Send where the owner writes.
 */
export function useMoved(button: RefObject<HTMLElement | null>): Meant {
  const host = useHost();
  const before = useRef<Stand>(undefined);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  const look = useRef(() => {
    const [was, el] = [before.current, button.current];
    before.current = undefined;
    const now = was && el && standOf(el);
    if (!now || !hasMoved(was, now)) return;
    clearTimeout(rest.current);
    rest.current = rests(el);
  });
  useLayoutEffect(() => {
    if (!owns && button.current && (performance.now() - went < SETTLES || button.current.closest("[data-slot=decide], [data-slot=words]"))) rest.current = rests(button.current);
    return goes;
  }, [button]);
  useEffect(() => {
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
  const moved = () => {
    look.current(); // The tap can come before the next frame.
    return button.current?.dataset.moved !== undefined;
  };
  return {
    press: (el, by, means) => { down[by] = { on: el, button: el, stand: standOf(el), means, early: by === "finger" && moved() }; },
    isMeant: (el, by, means) => {
      const press = began[by];
      if (by === "key") return !press?.button || press.button === el && press.means === means;
      if (moved()) return false;
      // A screen reader can tap without any press. If there was one, it has to be on this button, as it is now.
      if (!press) return true;
      const now = standOf(el);
      return press.button === el && !press.early && press.means === means && !(press.stand && now && hasMoved(press.stand, now));
    },
  };
}

/** For a button that sends. `means` is what it does, in one text, and nothing while it is off. */
export interface Meant {
  /** Something went down on it. */
  press: (el: HTMLElement, by: "finger" | "key", means: string | undefined) => void;
  /** Whether the click that is handled now began on it, and it stood there and did the same then. A key has no place, so there only the last counts. */
  isMeant: (el: HTMLElement, by: "finger" | "key", means: string | undefined) => boolean;
}

/** For a button that is no answer by itself: whether the click began on it, or without any press. */
export const beganOn = (el: HTMLElement): boolean => !began.finger || began.finger.on instanceof Node && el.contains(began.finger.on);
