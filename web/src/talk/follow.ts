import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** A conversation stands on a page of its own, or in a panel that scrolls by itself. */
export function whatScrolls(inside: Element): Element | Window {
  for (let one = inside.parentElement; one && one !== document.body; one = one.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(one).overflowY) && one.scrollHeight > one.clientHeight) return one;
  }
  return window;
}

const NEAR = 48;
/** So close to the end, a button to it would only cover its last lines. */
const FAR = 160;

const heightOf = (scrolls: Element | Window) => (scrolls instanceof Window ? document.documentElement : scrolls).scrollHeight;

/**
 * Keeps the end in sight while `list` grows, or what stands over its end in `foot`, for as long as the owner is there. `away`
 * says that they are not. `begins` is whether the page opens at the end.
 */
export function useFollow(list: RefObject<HTMLElement | null>, foot: RefObject<HTMLElement | null>, end: RefObject<HTMLElement | null>, begins: boolean) {
  const follows = useRef(begins);
  const [away, setAway] = useState(false);
  const was = useRef({ tall: 0, wide: 0 });
  const down = useCallback(() => {
    follows.current = true;
    end.current?.scrollIntoView({ block: "end" });
    if (end.current) was.current = { tall: heightOf(whatScrolls(end.current)), wide: list.current!.offsetWidth };
  }, [list, end]);
  const look = useCallback((event?: Event) => {
    const mark = end.current;
    if (!mark) return;
    const scrolls = whatScrolls(mark);
    if (event && event.target !== (scrolls instanceof Window ? document : scrolls)) return;
    const bottom = scrolls instanceof Window ? innerHeight : scrolls.getBoundingClientRect().bottom;
    const below = mark.getBoundingClientRect().bottom - bottom;
    const there = below <= NEAR;
    const before = was.current;
    const now = { tall: heightOf(scrolls), wide: list.current!.offsetWidth };
    // A wider window makes the text shorter and can leave them at its end, which more than one event tells. That is not the owner either: a panel that moves brings them back. Each other width is also heard of below, and only then does this one count.
    if (event && !follows.current && there && now.tall < before.tall && now.wide !== before.wide) return;
    was.current = now;
    // Rows that are drawn on the way push the end further down. That is not the owner, who leaves it.
    if (event && follows.current && !there && now.tall !== before.tall) return down();
    // What opens at its beginning stays there until the owner goes to the end. While it is short, its end is in sight anyway.
    if (begins || event && list.current!.offsetHeight > innerHeight) follows.current = there;
    setAway(below > FAR);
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
    grows.observe(foot.current!);
    own.addEventListener("click", opens, true);
    document.addEventListener("scroll", look, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      grows.disconnect();
      own.removeEventListener("click", opens, true);
      document.removeEventListener("scroll", look, true);
    };
  }, [list, foot, look, down]);
  return { away, down };
}
