import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** A conversation stands on a page of its own, or in a panel that scrolls by itself. */
export function whatScrolls(inside: Element): Element | Window {
  let could: Element | undefined;
  for (let one = inside.parentElement; one && one !== document.body; one = one.parentElement) {
    const { overflowY, position } = getComputedStyle(one);
    if (/auto|scroll/.test(overflowY)) {
      if (one.scrollHeight > one.clientHeight) return one;
      could ??= one;
    }
    // What is fixed to the window never scrolls with the page, also while it is short.
    if (position === "fixed" && could) return could;
  }
  return window;
}

const NEAR = 48;

const heightOf = (scrolls: Element | Window) => (scrolls instanceof Window ? document.documentElement : scrolls).scrollHeight;

/**
 * Keeps the end in sight while `list` grows, for as long as the owner is there. `away` says that they are not. `begins`
 * is whether the page opens at the end.
 */
export function useFollow(list: RefObject<HTMLElement | null>, end: RefObject<HTMLElement | null>, begins: boolean) {
  const follows = useRef(begins);
  const [away, setAway] = useState(false);
  const tall = useRef(0);
  const down = useCallback(() => {
    follows.current = true;
    end.current?.scrollIntoView({ block: "end" });
    if (end.current) tall.current = heightOf(whatScrolls(end.current));
  }, [end]);
  const look = useCallback((event?: Event) => {
    const mark = end.current;
    if (!mark) return;
    const scrolls = whatScrolls(mark);
    if (event && event.target !== (scrolls instanceof Window ? document : scrolls)) return;
    const bottom = scrolls instanceof Window ? innerHeight : scrolls.getBoundingClientRect().bottom;
    const there = mark.getBoundingClientRect().bottom <= bottom + NEAR;
    const before = tall.current;
    tall.current = heightOf(scrolls);
    // Rows that are drawn on the way push the end further down. That is not the owner, who leaves it.
    if (event && follows.current && !there && tall.current !== before) return down();
    // What opens at its beginning stays there until the owner goes to the end. While it is short, its end is in sight anyway.
    if (begins || event && list.current!.offsetHeight > innerHeight) follows.current = there;
    setAway(!there);
  }, [list, end, begins, down]);
  useLayoutEffect(() => { if (begins) down(); }, [begins, down]);
  useEffect(() => {
    const own = list.current!;
    // What the owner opens grows too, and they want to read it from its beginning.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const opens = (event: Event) => {
      if (!(event.target as Element).closest("summary, button")) return;
      follows.current = false;
      clearTimeout(timer);
      timer = setTimeout(() => { timer = undefined; look(); }, 200);
    };
    const grows = new ResizeObserver(() => { if (follows.current) down(); else if (timer === undefined) look(); });
    grows.observe(own);
    own.addEventListener("click", opens, true);
    document.addEventListener("scroll", look, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      grows.disconnect();
      own.removeEventListener("click", opens, true);
      document.removeEventListener("scroll", look, true);
    };
  }, [list, look, down]);
  return { away, down };
}
