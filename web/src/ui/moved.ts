import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { Host } from "../api/host.ts";
import { useHost } from "./use.ts";

/** How long a button that the page moved takes no tap, in milliseconds. A finger on its way arrives by then. */
const SETTLES = 500;
/** Less than this, in pixels, puts no other button under a finger. */
const NEAR = 8;

/** Where a button stands, on the screen and in what scrolls around it, and what it says. */
interface Stand { x: number; y: number; left: number; top: number; scrolled: (readonly [Element, number])[]; says: string | null }

function standOf(el: HTMLElement): Stand | undefined {
  const { x, y, width } = el.getBoundingClientRect();
  if (!width) return undefined;
  let [left, top] = [x, y];
  const scrolled: Stand["scrolled"] = [];
  for (let around = el.parentElement; around; around = around.parentElement) {
    left += around.scrollLeft;
    top += around.scrollTop;
    scrolled.push([around, around.scrollTop]);
  }
  return { x, y, left, top, scrolled, says: el.textContent };
}

/** The page got too short to stay where it was scrolled to. So the browser scrolled, and not the owner. */
const isShorter = ({ scrolled }: Stand) => scrolled.some(([around, top]) => {
  // A phone can hide its address bar. Then more of the page is in sight than the page itself says.
  const sees = around === document.documentElement ? Math.max(around.clientHeight, innerHeight) : around.clientHeight;
  return top > around.scrollHeight - sees + 1;
});

/** Scrolling changes only where it is on the screen. What the browser scrolls to keep the view still changes only the other. */
const hasMoved = (was: Stand, now: Stand) =>
  Math.hypot(was.x - now.x, was.y - now.y) > NEAR && (Math.hypot(was.left - now.left, was.top - now.top) > NEAR || isShorter(was));

/** Whether the owner's own tap or key is being handled. What follows from it at once is no surprise. It ends as soon as news comes, because then nobody can tell the two apart. */
let owns = false;
const own = () => {
  if (owns) return;
  owns = true;
  setTimeout(() => (owns = false));
};

/** What a finger, the mouse or a key went down on. The rest is there only if that was a button that sends. */
interface Press { on: EventTarget | null; nth?: number; button?: HTMLElement; stand?: Stand | undefined; means?: string | undefined; early?: boolean }
/** What is down now, a finger or the mouse. Each by itself, because one can rest somewhere while another one taps. */
const fingers = new Map<number, Press>();
/**
 * What went up, and when. On a page that is busy several can go up before the first of their clicks comes, seconds late. In
 * Chrome a click has the time and the pointer of its press. In Safari it has a time of its own. There it names the finger, or
 * the mouse, also for a finger, so that name says nothing. Then it belongs to the newest press without a click.
 */
let lifted: { press: Press; at: number; pointer: number; nth: number; clicked?: true }[] = [];
/** The number of the mouse, always. */
const MOUSE = 1;
/** Counts what goes down and up, because the times of two can be the same. */
let count = 0;
/** Nobody taps more often than this before the first click comes. */
const WAIT = 20;
/** The keys that press a button, while they are down. */
const keys = new Map<string, Press>();
/** What goes down now, so that a button can add to it what it is. */
let last: Press | undefined;
/** What the click began with that is handled now, if it is one of a finger or the mouse, and if anything went down at all. */
let began: Press | undefined;
/** The same for a click of a key. The browser makes that while it handles the key. */
let key: Press | undefined;
/** How long Enter counts, in milliseconds, if the page never hears that it went up. It clicks as it goes down. */
const ENDS = 1000;

/** Enter clicks as it goes down, and the space bar as it goes up. That it went up, the page may never hear, for example if another window comes. */
const clicks = (name: string, within?: number) => {
  const press = key = keys.get(name);
  setTimeout(() => { if (key === press) key = undefined; }, within);
};

/**
 * Follows every press on the page. A button cannot do that itself: on a touch screen the browser gives the click to
 * whatever is under the finger by its end, also to a button that came there meanwhile and saw no press at all.
 */
export function followPresses(host: Pick<Host, "subscribe">): void {
  for (const kind of ["click", "keydown", "input"]) addEventListener(kind, own, true);
  addEventListener("pointerdown", ({ target, pointerId }) => { fingers.set(pointerId, last = { on: target, nth: ++count }); }, true);
  addEventListener("pointercancel", ({ pointerId }) => { fingers.delete(pointerId); }, true);
  addEventListener("pointerup", ({ pointerId, timeStamp }) => {
    // One that went down where the page could not see it, such as in a closed frame, meant nothing here.
    lifted.push({ press: fingers.get(pointerId) ?? { on: null }, at: timeStamp, pointer: pointerId, nth: ++count });
    lifted = lifted.slice(-WAIT);
    fingers.delete(pointerId);
  }, true);
  addEventListener("keydown", ({ target, key: name, repeat }) => {
    last = undefined;
    if (!repeat && (name === " " || name === "Enter")) keys.set(name, last = { on: target });
    clicks(name, ENDS);
  }, true);
  addEventListener("keyup", ({ key: name }) => {
    clicks(name);
    keys.delete(name);
  }, true);
  addEventListener("click", ({ detail, isTrusted, timeStamp, pointerId }) => {
    began = undefined;
    if (detail === 0) return;
    const surely = lifted.findLast(({ at, pointer }) => at === timeStamp && pointer === pointerId);
    const named = !surely && pointerId !== MOUSE;
    // While iOS takes a selection away it says of a tap only that it began, and gives the click all the same.
    const down = named ? fingers.get(pointerId) : undefined;
    const known = surely ?? (named ? lifted.findLast(({ clicked, pointer }) => !clicked && pointer === pointerId) : undefined);
    const its = known ?? lifted.findLast(({ clicked }) => !clicked);
    // What went down after that and is still down can be meant as well, and then nobody knows.
    const unsure = !known && [...fingers.values()].some(({ nth }) => nth! > (its?.nth ?? 0));
    began = down ?? (unsure ? { on: null } : its?.press);
    // One that the page makes itself leaves the browser's own to come.
    if (!isTrusted) return;
    if (down) return void fingers.delete(pointerId);
    // That one went up and nobody heard of it, or it goes up as one that nobody saw go down.
    if (!its) return fingers.clear();
    its.clicked = true;
    // What the same pointer did before never clicks any more, such as with the right button. Another one's click can still come.
    if (surely) lifted = lifted.filter((one) => one.pointer !== surely.pointer || one.at >= surely.at);
  }, true);
  // Before any button hears of it, because this is there first.
  host.subscribe((news) => { if (news) owns = false; });
}

/** When the last button went without a tap of the owner. Another one can come in its place. */
let went = -Infinity;

/** Whether the tap that is handled lets go of what was sent. */
let letsGo = false;
/**
 * Call it before a tap of the owner lets go of what was sent. Another field can come with that at once, with another reader and
 * other words, so its buttons are new although the tap was the owner's own.
 */
export const comesNew = () => {
  letsGo = true;
  setTimeout(() => (letsGo = false));
};

/** For whatever holds buttons and goes as one, such as the bar at the bottom. Call it while the page draws that. */
export const goes = () => { if (!owns) went = performance.now(); };

/** Each button that sends, by what looks where it stands. What that gives looks once more and lets it rest if it moved. */
const standing = new Set<() => () => void>();

/** For whatever moves the page without news of the Host, such as a panel that gets another height. `draws` has to draw it at once. */
export function shifts(draws: () => void): void {
  const looks = [...standing].map((look) => look());
  draws();
  for (const again of looks) again();
}

/**
 * Whether this button came a moment ago, or does something else or for somebody else since then. A key asks only this: it is
 * aimed at no place, but nobody has read yet who gets the words now.
 */
export function isNew(button: HTMLElement): boolean {
  looks.get(button)?.look(); // The key can come before the next frame.
  return button.dataset.new !== undefined;
}
const looks = new WeakMap<HTMLElement, { look: () => void; rest: Rest }>();

/** What this button sends is something else since now, which the owner did not write. So it is new, also right after a tap of theirs. */
export const renews = (button: HTMLElement): void => {
  const its = looks.get(button);
  if (its) rests(button, its.rest, true);
};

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
 * button stands over the page, so one that comes there covers what the owner may have aimed at. So does Stop, which comes beside Send where the owner writes,
 * and Interrupt now, which comes where Take back stood.
 * `who` is whom a tap reaches, if the button does not say it itself. Another one makes it new.
 */
export function useMoved(button: RefObject<HTMLElement | null>, who?: string): Meant {
  const host = useHost();
  const before = useRef<Stand>(undefined);
  const rest = useRef<Rest>({});
  const reaches = useRef(who);
  const look = useRef((ends = true) => {
    const [was, el] = [before.current, button.current];
    if (ends) before.current = undefined;
    const now = was && el && standOf(el);
    if (!now) return;
    // In the bar at the bottom a button can also stay where it is and do something else from now on.
    const isOther = was.says !== now.says;
    if (!isOther && !hasMoved(was, now)) return;
    rests(el, rest.current, isOther);
  });
  const stands = useRef<HTMLElement>(undefined);
  useLayoutEffect(() => {
    // Another one can take its place, such as one without a menu beside it. It is new for as long as the last one was.
    const [was, el] = [stands.current, button.current];
    if (!el || el === was) return;
    stands.current = el;
    looks.set(el, { look: look.current, rest: rest.current });
    if (was?.dataset.moved !== undefined) rests(el, rest.current, was.dataset.new !== undefined);
  });
  const checks = useRef(() => {
    const was = button.current && standOf(button.current);
    return () => {
      const now = was && button.current && standOf(button.current);
      // However little it is: many small steps lead as far as a large one. And the owner cannot scroll meanwhile, but a page that gets shorter does so by itself.
      if (!now || was.says === now.says && was.x === now.x && was.y === now.y) return;
      rests(button.current!, rest.current, false);
    };
  });
  useLayoutEffect(() => {
    if (reaches.current !== who && !owns && button.current) rests(button.current, rest.current, true);
    reaches.current = who;
  }, [who, button]);
  useLayoutEffect(() => {
    if (button.current && (letsGo || !owns && (performance.now() - went < SETTLES || button.current.closest("[data-slot=decide], [data-slot=words], [data-slot=tray]")))) rests(button.current, rest.current, true);
    const its = checks.current;
    standing.add(its);
    return () => {
      standing.delete(its);
      goes();
    };
  }, [button]);
  useEffect(() => {
    let frame = 0;
    const leave = host.subscribe(() => {
      // More news can come before that frame, and hide what the first did: a page that got shorter can get longer again.
      if (before.current) look.current(false);
      if (owns || before.current || !button.current) return;
      before.current = standOf(button.current);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => look.current());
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
  // The focus stays on a button that changed, and most say themselves what they do now. One with `who` does not say whom it reaches.
  const early = (by: "finger" | "key") => (by === "finger" ? moved() : who !== undefined && button.current !== null && isNew(button.current));
  return {
    press: (el, by, means) => { if (last) Object.assign(last, { button: el, stand: standOf(el), means, early: early(by) }); },
    isMeant: (el, by, means) => {
      if (early(by)) return false;
      if (by === "key") return !key?.button || !key.early && key.button === el && key.means === means && key.stand?.says === el.textContent;
      // A screen reader can tap without any press. If there was one, it has to be on this button, as it is now.
      if (!began) return true;
      const now = standOf(el);
      return began.button === el && !began.early && began.means === means && !(began.stand && now && (began.stand.says !== now.says || hasMoved(began.stand, now)));
    },
  };
}

/** For a button that sends. `means` is what it does, in one text, and nothing while it is off. */
export interface Meant {
  /** Something went down on it. */
  press: (el: HTMLElement, by: "finger" | "key", means: string | undefined) => void;
  /** Whether the click that is handled now began on it, and it stood there and did the same then. A key has no place, so there only what it did and said counts, and with `who` whether that was new. */
  isMeant: (el: HTMLElement, by: "finger" | "key", means: string | undefined) => boolean;
}

/** For a button that is no answer by itself: whether the click began on it, or without any press. */
export const beganOn = (el: Element): boolean => !began || began.on instanceof Node && el.contains(began.on);
