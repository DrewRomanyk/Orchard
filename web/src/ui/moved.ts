import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { Host } from "../api/host.ts";
import { TAKES } from "./takes.ts";
import { useHost } from "./use.ts";

/** How long a button that the page moved takes no tap, in milliseconds. A finger on its way arrives by then. */
export const SETTLES = 500;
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

/** The same for what lies around a finger that is down. The finger stays where it is on the screen, so scrolling puts something else there too. */
const hasSlid = (was: Stand, now: Stand, near = NEAR) => was.says !== now.says || Math.hypot(was.x - now.x, was.y - now.y) > near;

/** Whether the owner's own tap or key is being handled. What follows from it at once is no surprise. It ends as soon as news comes, because then nobody can tell the two apart. */
let owns = false;
const own = () => {
  if (owns) return;
  owns = true;
  setTimeout(() => (owns = false));
};

/** How a button was when something went down on it or beside it. Only one that sends means something. */
interface Was { stand?: Stand | undefined; means?: string | undefined; early?: boolean | undefined }
/**
 * What a finger, the mouse or a key went down on. `button` is there only if that was one that sends, and `beside` only if
 * it was nothing that takes a tap itself: then a browser can give the tap to one of these.
 */
interface Press extends Was { on: EventTarget | null; at: number; nth?: number; x?: number; y?: number; button?: HTMLElement; beside?: Map<HTMLElement, Near> | undefined }
/** How far something is from the finger, and what lies on top there, a little within its edge and right at it. */
interface Near extends Was { far: number; tops: (Element | null)[] }
/** Farther from a finger than this, in pixels, no browser looks for something that takes its tap. Safari on a phone looks 7, and not 12. */
const REACH = 16;
/** What every button that sends does now, and whether the page has just moved it. */
const guards = new WeakMap<Element, { means: () => string | undefined; moved: () => boolean }>();

/** Whether it, or the list that it stands in, rests because the page moved it. */
const isResting = (el: Element) => el.closest("[data-moved]") !== null;

/** Everything that takes a tap itself and that a browser could give one to that went down there. */
function around(x: number, y: number): Map<HTMLElement, Near> {
  const near = new Map<HTMLElement, Near>();
  for (const el of document.querySelectorAll<HTMLElement>(TAKES)) {
    const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
    const far = Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));
    if (!width || far > REACH) continue;
    // Its place that is nearest to the finger. Corners are round, and something can lie over all but the edge, so one of the two says too little.
    const tops = [NEAR, 1].map((within) => {
      const [aside, down] = [Math.min(within, width / 2), Math.min(within, height / 2)];
      const there = document.elementFromPoint(Math.min(Math.max(x, left + aside), right - aside), Math.min(Math.max(y, top + down), bottom - down));
      return el.contains(there) ? el : there;
    });
    const guard = guards.get(el);
    near.set(el, { stand: standOf(el), means: guard?.means(), early: guard ? guard.moved() : isResting(el), far, tops });
  }
  return near;
}
/** One whose start the page did not see. It was before everything that the page knows. */
const unseen = (): Press => ({ on: null, at: -Infinity });
/** What is down now, a finger or the mouse. Each by itself, because one can rest somewhere while another one taps. */
const fingers = new Map<number, Press>();
/**
 * What went up, and when. On a page that is busy several can go up before the first of their clicks comes, seconds late. In
 * Chrome a click has the time and the pointer of its press. In Safari it has a time of its own. There it names the finger, or
 * the mouse, also for a finger, so that name says nothing. Then it belongs to the newest press without a click.
 */
let lifted: { press: Press; at: number; pointer: number; nth: number; x: number; y: number; clicked?: true }[] = [];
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
/** What went up or clicked last. The click that a menu makes for its row, while the browser handles one of these, is this one's. Later ones have no press, such as those of software that taps by voice. */
let going: Press | undefined;
/** When the click began that is handled now, whichever it is. */
let since: number | undefined;
/** How long Enter counts, in milliseconds, if the page never hears that it went up. It clicks as it goes down. What `going` has counts as long. */
const ENDS = 1000;

const goesOn = (press: Press | undefined) => {
  going = press;
  setTimeout(() => { if (going === press) going = undefined; }, ENDS);
};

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
  addEventListener("pointerdown", ({ target, pointerId, timeStamp: at, clientX: x, clientY: y }) => {
    const on = target instanceof Element ? target : undefined;
    fingers.set(pointerId, last = { on: target, at, nth: ++count, x, y, early: on && isResting(on), beside: on?.closest(TAKES) ? undefined : around(x, y) });
  }, true);
  addEventListener("pointercancel", ({ pointerId }) => { fingers.delete(pointerId); }, true);
  addEventListener("pointerup", ({ pointerId, timeStamp, clientX: x, clientY: y }) => {
    // One that went down where the page could not see it, such as in a closed frame, meant nothing here.
    const press = fingers.get(pointerId) ?? unseen();
    goesOn(press);
    lifted.push({ press, at: timeStamp, pointer: pointerId, nth: ++count, x, y });
    lifted = lifted.slice(-WAIT);
    fingers.delete(pointerId);
  }, true);
  addEventListener("keydown", ({ target, key: name, repeat, timeStamp: at }) => {
    last = undefined;
    if (!repeat && (name === " " || name === "Enter")) keys.set(name, last = { on: target, at });
    clicks(name, ENDS);
  }, true);
  addEventListener("keyup", ({ key: name }) => {
    clicks(name);
    keys.delete(name);
  }, true);
  addEventListener("click", ({ detail, isTrusted, timeStamp, pointerId, clientX: x, clientY: y }) => {
    began = undefined;
    since = (isTrusted ? key : key ?? going)?.at;
    if (detail === 0) return;
    const surely = lifted.findLast(({ at, pointer }) => at === timeStamp && pointer === pointerId);
    const named = !surely && pointerId !== MOUSE;
    // While iOS takes a selection away it says of a tap only that it began, and gives the click all the same.
    const down = named ? fingers.get(pointerId) : undefined;
    const known = surely ?? (named ? lifted.findLast(({ clicked, pointer }) => !clicked && pointer === pointerId) : undefined);
    const its = known ?? lifted.findLast(({ clicked }) => !clicked);
    // What went down after that and is still down can be meant as well, and then nobody knows.
    const unsure = !known && [...fingers.values()].some(({ nth }) => nth! > (its?.nth ?? 0));
    began = down ?? (unsure ? unseen() : its?.press);
    // It can be the click of another one that went up. A tap beside a button needs to be sure, so only this one may have ended there.
    const waiting = lifted.filter(({ clicked }) => !clicked);
    if (began && !down && !known && waiting.length > 1) {
      const first = waiting.find((one) => Math.hypot(one.x - x, one.y - y) <= NEAR);
      if (first !== its) began = { ...began, beside: undefined };
    }
    // One that the page makes itself leaves the browser's own to come.
    if (!isTrusted) return;
    goesOn(began);
    since = began?.at;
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

/** When the owner's own tap brought another button that decides more than the one they tapped. */
let brought = -Infinity;

/** Call it in such a tap. Whatever then comes under the same finger rests, so that a second tap in haste is no second choice. */
export const brings = () => { brought = performance.now(); };

/**
 * Whether this button came a moment ago, or does something else or for somebody else since then. A key asks only this: it is
 * aimed at no place, but nobody has read yet who gets the words now.
 */
export function isNew(button: HTMLElement): boolean {
  looks.get(button)?.(); // The key can come before the next frame.
  return button.dataset.new !== undefined;
}
const looks = new WeakMap<HTMLElement, () => void>();

/** What this button sends is something else since now, which the owner did not write. So it is new, also right after a tap of theirs. */
export const renews = (button: HTMLElement): void => {
  if (looks.has(button)) rests(button, true);
};

type Rest = Partial<Record<"moved" | "new", ReturnType<typeof setTimeout>>>;
const resting = new WeakMap<Element, Rest>();
/**
 * It stands at the button itself, so that nothing is drawn again for it, and the tests can wait as a person does. One that is
 * new takes no tap either. Each has its own time, or a new one that moves again and again would never take a key.
 */
const rests = (el: HTMLElement, isNew = false, long = SETTLES) => {
  const rest = resting.get(el) ?? {};
  resting.set(el, rest);
  for (const what of isNew ? ["moved", "new"] as const : ["moved"] as const) {
    clearTimeout(rest[what]);
    el.dataset[what] = "";
    rest[what] = setTimeout(() => delete el.dataset[what], long);
  }
};

/**
 * For whatever moves the page without news of the Host, such as a panel that gets another height. `draws` has to draw it at once.
 * Every button that sends and moved farther than `near` on the screen rests. By itself that is any move, because many small steps lead as
 * far as a large one. And the owner cannot scroll meanwhile, but a page that gets shorter does so by itself.
 */
export function shifts(draws: () => void, near = 0): void {
  const before = [...document.querySelectorAll<HTMLElement>(TAKES)].filter((el) => guards.has(el)).map((el) => [el, standOf(el)] as const);
  draws();
  for (const [el, was] of before) {
    const now = standOf(el);
    if (was && now && hasSlid(was, now, near)) rests(el);
  }
}

/**
 * What the page says about a tap that did not count can move the buttons, and then the same tap once more would meet another one.
 * So those rest as if news had moved them. `says` draws it at once.
 */
export const refuses = (says: () => void): void => shifts(says, NEAR);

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
  // An answer on Home first appears with its reader, outside the bar and the field.
  const reaches = useRef<string>(undefined);
  const look = useRef((ends = true) => {
    const [was, el] = [before.current, button.current];
    if (ends) before.current = undefined;
    const now = was && el && standOf(el);
    if (!now) return;
    // In the bar at the bottom a button can also stay where it is and do something else from now on.
    const isOther = was.says !== now.says;
    if (!isOther && !hasMoved(was, now)) return;
    rests(el, isOther);
  });
  const stands = useRef<HTMLElement>(undefined);
  useLayoutEffect(() => {
    // Another one can take its place, such as one without a menu beside it. It is new for as long as the last one was.
    const [was, el] = [stands.current, button.current];
    if (!el || el === was) return;
    stands.current = el;
    looks.set(el, look.current);
    if (was?.dataset.moved !== undefined) rests(el, was.dataset.new !== undefined);
  });
  useLayoutEffect(() => {
    if (reaches.current !== who && !owns && button.current) rests(button.current, true);
    reaches.current = who;
  }, [who, button]);
  useLayoutEffect(() => {
    if (button.current && performance.now() - brought < SETTLES) rests(button.current, true, 2 * SETTLES);
    else if (button.current && (letsGo || !owns && (performance.now() - went < SETTLES || button.current.closest("[data-slot=decide], [data-slot=words], [data-slot=tray]")))) rests(button.current, true);
    return goes;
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
  /** News moves all answers to a question together, so the first one says it for all. What `shifts` draws can also move only one of them. */
  const moved = (el: HTMLElement) => {
    look.current(); // The tap can come before the next frame.
    return [button.current, el].some((one) => one?.dataset.moved !== undefined);
  };
  // The focus stays on a button that changed, and most say themselves what they do now. One with `who` does not say whom it reaches.
  const early = (el: HTMLElement, by: "finger" | "key") => (by === "finger" ? moved(el) : who !== undefined && button.current !== null && isNew(button.current));
  return {
    press: (el, by, means) => { if (last) Object.assign(last, { button: el, stand: standOf(el), means, early: early(el, by) }); },
    misses: (el, by, means) => {
      if (early(el, by)) return "changed";
      if (by === "finger") return !began || began.button !== el ? missOf(el, means) : isAsItWas(el, began, means) ? undefined : "changed";
      if (!key?.button) return undefined;
      if (key.button !== el) return key.button.isConnected ? "unclear" : "changed";
      return !key.early && key.means === means && key.stand?.says === el.textContent ? undefined : "changed";
    },
    stands: (el, means) => { if (el) guards.set(el, { means, moved: () => moved(el) }); },
  };
}

/** For a button that sends. `means` is what it does, in one text, and nothing while it is off. */
export interface Meant {
  /** Something went down on it. */
  press: (el: HTMLElement, by: "finger" | "key", means: string | undefined) => void;
  /**
   * Why the click that is handled now was not meant for it, if it was not. It has to begin on it or right beside it, and the button has to stand
   * there and do the same then. A key has no place, so there only what it did and said counts, and with `who` whether that was new.
   */
  misses: (el: HTMLElement, by: "finger" | "key", means: string | undefined) => Miss | undefined;
  /** For a tap that begins beside it. Call it whenever the button is drawn. */
  stands: (el: HTMLElement | null, means: () => string | undefined) => void;
}

/** The page changed what stands there, or nobody can tell what the owner meant. */
export type Miss = "changed" | "unclear";
/** What stands beside a button is short, or the button would move for it. */
export const UNCLEAR = "It was not clear what you meant, so nothing was sent.";

const isAsItWas = (el: HTMLElement, was: Was, means?: string) => {
  const now = standOf(el);
  return !was.early && was.means === means && !(was.stand && now && (was.stand.says !== now.says || hasMoved(was.stand, now)));
};

/**
 * Why the click that is handled now was not meant for this, if it was not. On a touch screen a browser gives a tap also to what is right
 * beside the finger. That counts if the finger went down on nothing that takes a tap itself, if everything around it is there
 * as it was then, and if nothing else is about as near: Safari does not always give the tap to the nearest one. Without any press it is a screen reader.
 */
export function missOf(el: HTMLElement, means?: string): Miss | undefined {
  if (!began) return undefined;
  if (beganOn(el) && !guards.has(el)) return began.early ? "changed" : undefined;
  const { on, x, y, beside } = began;
  if (!on) return "unclear";
  if (document.elementFromPoint(x!, y!) !== on) return "changed";
  // What takes a tap itself was meant itself.
  if (!beside) return "unclear";
  const now = around(x!, y!);
  const [was, its] = [beside.get(el), now.get(el)];
  for (const one of new Set([...beside.keys(), ...now.keys()])) {
    const [then, today] = [beside.get(one), now.get(one)];
    // It came, it went, or something that lay over it did.
    if (!then || !today || then.tops.some((one, i) => one !== today.tops[i]) || hasSlid(then.stand!, today.stand!)) return "changed";
  }
  // No browser gives a tap to something that is so far away.
  if (!was || !its) return "unclear";
  if (!isAsItWas(el, was, means)) return "changed";
  // Less than that can still change which one is the nearest, so it has to be this one at both ends.
  const isElse = (near: Map<HTMLElement, Near>, own: Near) => [...near].some(([one, { far, tops }]) =>
    !one.contains(el) && tops.some((top) => top === one || top?.contains(one)) && far < own.far + NEAR);
  return isElse(beside, was) || isElse(now, its) ? "unclear" : undefined;
}

/** For a button that is no answer by itself: whether the click began on it, or without any press. */
export const beganOn = (el: Element): boolean => !began || began.on instanceof Node && el.contains(began.on);

/**
 * For what follows from a tap on any button: whether it began before this moment, by `performance.now()`. A tap without any press,
 * such as one of a screen reader, has no time before it.
 */
export const beganBefore = (moment: number): boolean => since !== undefined && since < moment;
