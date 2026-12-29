import { Component, type RefObject } from "react";
import { whatScrolls } from "../talk/follow.ts";

interface Held { el: Element; top: number }

/** The first thing within `around` that begins in sight. What lies over the page or is only read aloud stands somewhere else. */
function firstIn(around: Element, upper: number, lower: number): Held | undefined {
  for (const el of around.children) {
    const { top, bottom, height } = el.getBoundingClientRect();
    if (height === 0 || bottom <= upper || top >= lower || /absolute|fixed|sticky/.test(getComputedStyle(el).position)) continue;
    if (top >= upper) return { el, top };
    const inside = firstIn(el, upper, lower);
    if (inside) return inside;
  }
  return undefined;
}

/** What covers the upper edge when nothing begins in sight, such as one long paragraph. */
function covers(around: Element, upper: number): Element | undefined {
  for (const el of around.children) {
    const { top, bottom } = el.getBoundingClientRect();
    if (top >= upper || bottom <= upper || /absolute|fixed|sticky/.test(getComputedStyle(el).position)) continue;
    return covers(el, upper) ?? el;
  }
  return undefined;
}

/** What the owner reads first. At the very beginning of the page they see what comes there. */
function readsNow(box: HTMLElement): Held | undefined {
  const scrolls = whatScrolls(box);
  const all = scrolls instanceof Window ? document.documentElement : scrolls;
  if (all.scrollTop <= 0) return undefined;
  const { top, bottom } = scrolls instanceof Window ? { top: 0, bottom: innerHeight } : scrolls.getBoundingClientRect();
  // Below the bar that sticks to the upper edge.
  return firstIn(box, top + (parseFloat(getComputedStyle(all).scrollPaddingTop) || 0) - 1, bottom);
}

/**
 * Keeps what the owner reads in its place when something comes or goes above it. WebKit says that it does so by itself
 * (`overflow-anchor`), and still let a line move by 467 px. This looks after the browser did its part, so where that
 * worked nothing is left to do. It stands inside `box` and is drawn again together with it.
 */
export class Holds extends Component<{ box: RefObject<HTMLElement | null> }> {
  override getSnapshotBeforeUpdate(): Held | null { return (this.props.box.current && readsNow(this.props.box.current)) ?? null; }
  override componentDidUpdate(_: unknown, __: unknown, was: Held | null) {
    // When it went away itself, as after an answer, what stands above it is still where it was.
    if (!was?.el.isConnected || !was.el.getClientRects().length) return;
    const moved = was.el.getBoundingClientRect().top - was.top;
    if (Math.abs(moved) >= 1) whatScrolls(was.el).scrollBy(0, moved);
  }
  override render() { return null; }
}

/**
 * Notes what the owner reads in `box`, and gives what brings them back there once the box scrolls with something else and has
 * another width. `scrolls` is what it scrolls with, and `edge` where one begins to see it. Nothing at the very beginning.
 */
export function readsOn(box: Element, scrolls: () => Element, edge: () => number): (() => void) | undefined {
  if (scrolls().scrollTop <= 0) return undefined;
  const upper = edge();
  const first = firstIn(box, upper - 1, innerHeight);
  const el = first?.el ?? covers(box, upper);
  if (!el) return undefined;
  const { top, height } = el.getBoundingClientRect();
  return () => {
    // Another panel begins where it wants to.
    if (!box.contains(el)) return;
    const is = el.getBoundingClientRect();
    scrolls().scrollTop += is.top - edge() + (first ? upper - top : is.height * (upper - top) / height);
  };
}
