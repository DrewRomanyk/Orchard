// Guards tap: a button that the page moved takes no tap
import assert from "node:assert/strict";
import { after, before, beforeEach, test, type TestContext } from "node:test";
import type { ViteDevServer } from "vite";
import { pageLoader } from "./page.ts";

// Whether a real page moves a button is for the browser tests. Here is what follows from it, with a button that
// stands where a test says.

/** What the hook gets instead of React, the Host and the browser. */
const page = {
  /** The Host said something, and the page has not drawn it yet. */
  news: (_isNews?: boolean) => {},
  /** The page has drawn it. */
  drawn: () => {},
  /** The page itself changed something that it shows, such as a draft. */
  itself: () => {},
  /** The owner taps or types. */
  own: () => fires("input"),
};
const listeners: Record<string, ((event: object) => void)[]> = {};
/** Each event has a time of its own, unless a test says that a click has the one of its press. */
let stamps = 0;
const fires = (kind: string, event: object = {}) => {
  const all = { isTrusted: true, timeStamp: ++stamps, ...event };
  listeners[kind]?.forEach((hears) => hears(all));
};
const button = { x: 0, y: 100, scrolled: 0, most: 1000, says: "Accept", inBar: false, dataset: {} as Record<string, string> };
/** Two buttons are drawn one after the other: this ends the one there is, and another one comes in its place. */
let replace = () => {};
/** One is drawn where nothing went. */
let alone = () => {};
/** The place of something that is 80 by 30. */
const at = (x: number, y: number, width = 80) => ({ x, y, width, height: 30, left: x, right: x + width, top: y, bottom: y + 30 });
const element = {
  isConnected: true,
  dataset: button.dataset,
  get textContent() { return button.says; },
  closest: () => (button.inBar ? {} : null),
  contains(this: object, on: unknown) { return on === this || on === under && under !== box; },
  getBoundingClientRect: () => at(button.x, button.y),
  parentElement: { scrollLeft: 0, get scrollTop() { return button.scrolled; }, get scrollHeight() { return button.most + 600; }, clientHeight: 600, parentElement: null },
};

/** Another answer to the same question, which stands and says the same here. */
const beside = Object.create(element) as typeof element;

/** What lies around the button and takes no tap itself, or is another button. */
class Box {
  takes: boolean;
  constructor(takes = false) { this.takes = takes; }
  rests = false;
  closest(what: string) { return (what === "[data-moved]" ? this.rests : this.takes) ? this : null; }
  contains(_on?: unknown) { return false; }
}
const box = new Box();
/** A row beside it, which is no answer by itself. */
const other = { ...element, contains(this: object, on: unknown) { return on === this; }, textContent: "More", getBoundingClientRect: () => at(0, 130) };
/** What is there by the end, where the finger went down. */
let under: object | null = null;
const finger = { x: 0, y: 0 };
/** What takes a tap on this page, and what lies over one of them. */
let taking: object[] = [element, other];
const covers = new Map<object, object & { from?: number; below?: number; contains?: () => boolean }>();
const topAt = (x: number, y: number) => {
  if (x === finger.x && y === finger.y) return under;
  const it = (taking as (typeof element)[]).find((one) => {
    const { left, right, top, bottom } = one.getBoundingClientRect();
    // Its corners are round.
    if ((x - left < 3 || right - x < 3) && (y - top < 3 || bottom - y < 3)) return false;
    return x >= left && x <= right && y >= top && y <= bottom;
  });
  const over = it && covers.get(it);
  return over && x >= (over.from ?? 0) && y >= (over.below ?? 0) ? over : it ?? box;
};

let vite: ViteDevServer;
let isNew: typeof import("../../src/ui/moved.ts").isNew;
/** For a button that is no answer by itself. */
let isOn: () => boolean;
let isBefore: (moment: number) => boolean;
let missOf: typeof import("../../src/ui/moved.ts")["missOf"];
let refuses: typeof import("../../src/ui/moved.ts")["refuses"];
let shifts: typeof import("../../src/ui/moved.ts")["shifts"];
type Moved = ReturnType<typeof import("../../src/ui/moved.ts")["useMoved"]>;
let meant: Moved & { isMeant: (...it: Parameters<Moved["misses"]>) => boolean };
/** Something goes down on the button, or on something else, and what it does then. */
const down = (by: "finger" | "key", means: string | null = "accept", on: object = element, which: { pointerId?: number; key?: string; timeStamp?: number } = {}) => {
  fires(by === "finger" ? "pointerdown" : "keydown", { target: on, pointerId: 1, key: " ", ...which });
  if (on === element || on === beside) meant.press(on as unknown as HTMLElement, by, means ?? undefined);
};
/** It goes up. */
const up = (by: "finger" | "key", which: { pointerId?: number; key?: string; timeStamp?: number } = {}) => fires(by === "finger" ? "pointerup" : "keyup", { pointerId: 1, key: " ", ...which });
/** What the browser makes of it: a click on the button. */
const clicks = (by: "finger" | "key", means = "accept") => {
  fires("click", { detail: by === "finger" ? 1 : 0 });
  return meant.isMeant(element as unknown as HTMLElement, by, means);
};
/** It ends as a click on the button. */
const ends = (by: "finger" | "key", means = "accept") => { up(by); return clicks(by, means); };
/** Whether a whole tap now does nothing. */
const isMoved = () => { down("finger"); return !ends("finger"); };
let time = 10_000;
before(async () => {
  const all: ((news: boolean) => void)[] = [];
  const host = { subscribe: (hears: (news: boolean) => void) => (all.push(hears), () => {}) };
  page.news = () => all.forEach((hears) => hears(true));
  page.itself = () => all.forEach((hears) => hears(false));
  Object.assign(globalThis, {
    standIns: {
      useRef: (current: unknown) => ({ current }),
      useEffect: (effect: () => void) => effect(),
      useLayoutEffect: (effect: () => () => void) => {
        let end = effect();
        replace = () => { end(); end = effect(); };
        alone = () => { end = effect(); };
      },
      useHost: () => host,
    },
    addEventListener: (kind: string, hears: () => void) => (listeners[kind] ??= []).push(hears),
    requestAnimationFrame: (draws: () => void) => ((page.drawn = draws), 1),
    cancelAnimationFrame: () => {},
    Node: Box,
    Element: Box,
    document: { elementFromPoint: topAt, querySelectorAll: () => taking, documentElement: element.parentElement },
    innerHeight: 600,
  });
  vite = await pageLoader({
    name: "stand-ins",
    enforce: "pre",
    transform: (code, file) => (!file.endsWith("/moved.ts") ? undefined
      : `const { useRef, useEffect, useLayoutEffect, useHost } = globalThis.standIns;\n${code.replace(/^import .* from "(react|\.\/use\.ts)";$/gm, "")}`),
  });
  const { useMoved, followPresses, beganOn, ...rest } = (await vite.ssrLoadModule("/src/ui/moved.ts")) as typeof import("../../src/ui/moved.ts");
  isNew = rest.isNew;
  followPresses(host);
  ({ missOf, refuses, shifts } = rest);
  isOn = () => beganOn(element as unknown as HTMLElement);
  isBefore = rest.beganBefore;
  const one = useMoved({ current: element as unknown as HTMLElement });
  meant = { ...one, isMeant: (...it) => !one.misses(...it) };
});
before(() => { performance.now = () => time; });
after(() => vite.close());
beforeEach(() => {
  Object.assign(button, { x: 0, y: 100, scrolled: 0, most: 1000, says: "Accept", inBar: false });
  time += 10_000;
  delete button.dataset.moved;
  delete button.dataset.new;
  // Whatever the owner did in the test before is over.
  for (const pointerId of [1, 2]) fires("pointercancel", { pointerId });
  // And whatever went up has had its click.
  for (let i = 0; i < 20; i++) fires("click", { detail: 1 });
  page.news();
  page.drawn();
});
const still = (t: TestContext) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // Node's clock for tests puts a timer without a delay into no order with the others.
  const { setTimeout } = globalThis;
  globalThis.setTimeout = ((then: () => void, ms = 0) => setTimeout(then, ms)) as typeof setTimeout;
};

test("a button that the page moved takes no tap for half a second", (t) => {
  still(t);
  page.news();
  button.y = 40;
  page.drawn();
  assert.equal(isMoved(), true);
  t.mock.timers.tick(499);
  assert.equal(isMoved(), true);
  t.mock.timers.tick(1);
  assert.equal(isMoved(), false);
});

test("a button that a panel moved rests as after news, and one that stayed does not", (t) => {
  still(t);
  meant.stands(element as unknown as HTMLElement, () => means);
  shifts(() => {});
  assert.equal(isMoved(), false, "it stayed");
  shifts(() => { button.scrolled = 40; });
  assert.equal(isMoved(), false, "the browser kept it where the owner sees it");
  for (const [to, why] of [[{ y: button.y + 1 }, "many steps as small as this lead far"], [{ x: 1 }, "also to the side"], [{ y: 60, scrolled: 81 }, "the page got shorter and scrolled"], [{ says: "Stop" }, "it says something else"]] as const) {
    shifts(() => { Object.assign(button, to); });
    assert.equal(isMoved(), true, why);
    t.mock.timers.tick(500);
    assert.equal(isMoved(), false);
  }
  // The owner's own tap a moment before is no reason for it.
  page.own();
  shifts(() => { button.y = 80; });
  assert.equal(isMoved(), true);
  t.mock.timers.tick(400);
  shifts(() => { button.y = 100; });
  t.mock.timers.tick(499);
  assert.equal(isMoved(), true, "it moved once more, so it begins again");
  t.mock.timers.tick(1);
  assert.equal(isMoved(), false);
});

test("a button rests if news made the page so short that the browser had to scroll, and not if the owner scrolled", (t) => {
  still(t);
  Object.assign(button, { y: 60, scrolled: 400, most: 400 });
  page.news();
  Object.assign(button, { y: 160, scrolled: 300, most: 300 });
  page.drawn();
  assert.equal(isMoved(), true, "it stands at the same place of the page, and somewhere else on the screen");
  t.mock.timers.tick(500);
  page.news();
  Object.assign(button, { y: 180, scrolled: 280 });
  page.drawn();
  assert.equal(isMoved(), false, "the owner scrolled up from the end");
  Object.assign(button, { y: 60, scrolled: 400, most: 400 });
  page.news();
  Object.assign(button, { y: 160, scrolled: 300, most: 300 });
  page.news();
  button.most = 500;
  page.drawn();
  assert.equal(isMoved(), true, "more news made it longer again before the next frame");
  t.mock.timers.tick(500);
  // Without its address bar a phone shows 56 more than the page says, and so the page scrolls less far.
  Object.assign(globalThis, { innerHeight: 656 });
  Object.assign(button, { y: 60, scrolled: 344, most: 400 });
  page.news();
  Object.assign(button, { y: 100, scrolled: 304, most: 360 });
  page.drawn();
  assert.equal(isMoved(), true, "it got shorter by less than the bar");
  t.mock.timers.tick(500);
  Object.assign(globalThis, { innerHeight: 600 });
});

test("two steps before the next frame count as one, if each comes with news of its own", (t) => {
  still(t);
  page.news();
  button.y += 5;
  page.news();
  button.y += 5;
  page.drawn();
  assert.equal(isMoved(), true);
  t.mock.timers.tick(500);
});

test("a tap that comes before the next frame counts for what stood there too", (t) => {
  still(t);
  page.news();
  button.y = 40;
  assert.equal(isMoved(), true);
  t.mock.timers.tick(500);
});

test("a button that stayed, or that the owner moved, takes the tap at once", (t) => {
  still(t);
  page.news();
  button.y += 8;
  assert.equal(isMoved(), false, "nothing else came under the finger");
  page.news();
  Object.assign(button, { y: 20, scrolled: 88 });
  assert.equal(isMoved(), false, "the owner scrolled");
  page.own();
  page.itself();
  button.y = 300;
  assert.equal(isMoved(), false, "it follows from the owner's own tap");
  t.mock.timers.tick(1);
});

test("a button that does something else since the last news takes no tap for a moment, although it stayed", (t) => {
  still(t);
  page.news();
  button.says = "Accept and open the pull request";
  page.drawn();
  assert.equal(isMoved(), true);
  t.mock.timers.tick(500);
  assert.equal(isMoved(), false);
});

test("a button that comes in the place of another one takes no tap for a moment, unless the owner called it", (t) => {
  still(t);
  replace();
  assert.equal(isMoved(), true);
  t.mock.timers.tick(500);
  assert.equal(isMoved(), false);
  time += 10_000;
  page.own();
  replace();
  assert.equal(isMoved(), false, "it follows from the owner's own tap");
  t.mock.timers.tick(1);
});

test("a button that comes into the bar over the page takes no tap for a moment, although none stood there", (t) => {
  still(t);
  // The one before went long ago, or somewhere else.
  alone();
  assert.equal(isMoved(), false, "it stands in the page");
  t.mock.timers.tick(1);
  button.inBar = true;
  alone();
  assert.equal(isMoved(), true);
  t.mock.timers.tick(500);
});

test("a new button that then moves again and again takes a key after half a second, and a tap once it stands still", (t) => {
  still(t);
  replace();
  for (let y = 100; y < 500; y += 100) {
    t.mock.timers.tick(100);
    page.news();
    button.y = y + 100;
    page.drawn();
  }
  t.mock.timers.tick(100);
  assert.equal(isNew(element as unknown as HTMLElement), false);
  assert.equal(isMoved(), true);
  t.mock.timers.tick(400);
  assert.equal(isMoved(), false);
});

test("a key asks only whether the button is new or does something else, and not whether it moved", (t) => {
  still(t);
  const key = () => isNew(element as unknown as HTMLElement);
  page.news();
  button.y = 40;
  assert.equal(key(), false, "it is aimed at no place");
  assert.equal(isMoved(), true, "a tap is");
  page.news();
  button.says = "Queue";
  assert.equal(key(), true, "also before the next frame");
  page.news();
  button.y = 100;
  assert.equal(key(), true, "that it moves besides makes it no older");
  t.mock.timers.tick(499);
  assert.equal(key(), true);
  t.mock.timers.tick(1);
  assert.equal(key(), false);
  button.inBar = true;
  alone();
  assert.equal(key(), true, "it came just now");
  t.mock.timers.tick(500);
  assert.equal(key(), false);
});

test("news that comes while the owner types counts like any other", (t) => {
  still(t);
  page.own();
  page.news();
  button.y = 40;
  page.drawn();
  assert.equal(isMoved(), true, "it moved");
  t.mock.timers.tick(500);
  page.own();
  page.news();
  replace();
  assert.equal(isMoved(), true, "it came");
  t.mock.timers.tick(500);
  page.own();
  page.itself();
  replace();
  assert.equal(isMoved(), false, "no news came, so it follows from what the owner does");
  t.mock.timers.tick(500);
});

test("a tap counts only if it began on this button, as it is now", (t) => {
  still(t);
  down("finger");
  assert.equal(ends("finger"), true);
  down("finger", "accept", {});
  assert.equal(ends("finger"), false, "it began on something else");
  down("finger", "accept", beside);
  assert.equal(ends("finger"), false, "it began on the button beside it");
  down("finger");
  button.y = 60;
  assert.equal(ends("finger"), false, "it stood somewhere else");
  down("finger");
  Object.assign(button, { y: 20, scrolled: 40 });
  assert.equal(ends("finger"), true, "it only scrolled");
  down("finger", null);
  assert.equal(ends("finger"), false, "it was off");
  down("finger", "accept the older one");
  assert.equal(ends("finger"), false, "it did something else");
  down("finger");
  button.says = "Accept and start";
  assert.equal(ends("finger"), false, "it said something else");
  down("finger");
  assert.equal(ends("finger"), true, "the next tap counts");
});

test("a tap that began while the page had just moved it does not count, also if it ends later", (t) => {
  still(t);
  page.news();
  button.y = 40;
  page.drawn();
  down("finger");
  t.mock.timers.tick(500);
  assert.equal(ends("finger"), false);
});

test("a key needs no place, but the button has to do and say the same at its end", (t) => {
  still(t);
  page.news();
  button.y = 40;
  page.drawn();
  down("key");
  assert.equal(ends("key"), true, "right after the page moved it");
  down("key", "accept the older one");
  assert.equal(ends("key"), false, "it did something else when the key went down");
  down("key");
  button.says = "Accept and start";
  assert.equal(ends("key"), false, "it said something else, although nothing says that it does something else");
  down("key", null);
  assert.equal(ends("key"), false, "it was off");
  down("key", "accept", beside);
  assert.equal(ends("key"), false, "it went down on the button beside it");
  down("key", "accept the older one");
  fires("keydown", { target: element, key: " ", repeat: true });
  assert.equal(ends("key"), false, "it is still the same press while it is held");
  down("key", "accept", {});
  assert.equal(ends("key"), true, "the page taps a button for a key that went down where the owner writes");
  t.mock.timers.tick(500);
});

test("another key does not end the press of the one that is held", (t) => {
  still(t);
  down("key", "accept the older one");
  down("key", "accept", element, { key: "Shift" });
  assert.equal(ends("key"), false, "Shift went down on the button too, and it presses none");
  down("key", "accept the older one");
  down("key", "accept", element, { key: "Enter" });
  assert.equal(clicks("key"), true, "Enter clicks as it goes down");
  up("key", { key: "Enter" });
  assert.equal(ends("key"), false, "the space bar went down before");
  t.mock.timers.tick(500);
});

test("a screen reader taps without any press, whatever was pressed before", (t) => {
  still(t);
  assert.equal(clicks("key"), true);
  assert.equal(clicks("finger"), true, "some send a tap with a place");
  down("key", "accept", beside, { key: "Tab" });
  assert.equal(clicks("key"), true, "Tab went down on the button before this one");
  down("key", "accept", beside);
  assert.equal(ends("key"), false);
  t.mock.timers.tick(0);
  assert.equal(clicks("key"), true, "that press is over");
  down("key", "accept", beside, { key: "Enter" });
  assert.equal(clicks("key"), false);
  t.mock.timers.tick(1000);
  assert.equal(clicks("key"), true, "nobody said that this one went up, and it cannot click any more");
  down("key", "accept the older one");
  t.mock.timers.tick(5000);
  assert.equal(ends("key"), false, "the space bar clicks at its end, however long it was held");
  t.mock.timers.tick(0);
  down("finger", "accept", {});
  up("finger");
  assert.equal(clicks("finger"), false);
  assert.equal(clicks("finger"), true, "that tap has had its click");
  down("finger", "accept", {});
  fires("pointercancel", { pointerId: 1 });
  assert.equal(clicks("finger"), true, "a finger that scrolled is over");
  page.news();
  button.y = 40;
  page.drawn();
  assert.equal(clicks("finger"), false, "the page had just moved it, so this place meant something else");
  t.mock.timers.tick(500);
});

test("a finger that rests somewhere counts by its own start, whatever else is pressed meanwhile", (t) => {
  still(t);
  const rests = () => down("finger", "accept", {}, { pointerId: 2 });
  const lifts = () => { up("finger", { pointerId: 2 }); return clicks("finger"); };
  rests();
  fires("keydown", { target: {}, key: "Enter" });
  fires("click", { detail: 0 });
  up("key", { key: "Enter" });
  assert.equal(lifts(), false, "a key pressed another button, or the page itself did");
  rests();
  down("finger");
  assert.equal(ends("finger"), true, "the mouse tapped this button");
  assert.equal(lifts(), false, "that was the mouse");
  rests();
  down("finger", "accept", {});
  fires("pointercancel", { pointerId: 1 });
  assert.equal(lifts(), false, "another finger scrolled");
  rests();
  up("finger", { pointerId: 2 });
  down("finger");
  assert.equal(clicks("finger"), false, "its click came only after the next one went down");
  assert.equal(ends("finger"), true);
  rests();
  t.mock.timers.tick(1000);
  assert.equal(clicks("finger"), false, "a finger that is still down does not click");
  assert.equal(lifts(), false);
});

test("a tap on the button counts, whatever else happens during it", (t) => {
  still(t);
  down("finger");
  down("finger", "accept", {}, { pointerId: 2 });
  fires("pointercancel", { pointerId: 2 });
  assert.equal(ends("finger"), true, "another finger scrolled");
  down("finger");
  fires("keydown", { target: {}, key: "Enter" });
  fires("click", { detail: 0 });
  up("key", { key: "Enter" });
  assert.equal(ends("finger"), true, "a key pressed another button");
  up("finger", { pointerId: 7 });
  assert.equal(clicks("finger"), false, "but nobody saw where this one went down");
});

test("the click of a finger can come long after it went up, because the page is busy", (t) => {
  still(t);
  down("finger", "accept", {});
  up("finger");
  t.mock.timers.tick(60_000);
  assert.equal(clicks("finger"), false, "it began on something else");
  down("finger", "accept", {}, { pointerId: 2 });
  down("finger");
  up("finger", { pointerId: 2 });
  up("finger");
  t.mock.timers.tick(60_000);
  assert.equal(clicks("finger"), true, "the mouse, which tapped this button");
  assert.equal(clicks("finger"), false, "the finger, after that click");
  down("finger", "accept", {});
  up("finger");
  fires("click", { detail: 1, isTrusted: false });
  assert.equal(clicks("finger"), false, "a click that the page made was not the one of the finger");
});

test("a click with the time of a press belongs to that one, in whatever order they come", (t) => {
  still(t);
  /** A press that goes up at that time, and its click. */
  const tap = (at: number, on: object, pointerId = 1) => { down("finger", "accept", on, { pointerId }); fires("pointerup", { pointerId, timeStamp: at }); };
  const comes = (at: number, pointerId = 1) => { fires("click", { detail: 1, timeStamp: at, pointerId }); return meant.isMeant(element as unknown as HTMLElement, "finger", "accept"); };
  for (const at of [-99, -98, -97]) tap(at, {});
  assert.deepEqual([comes(-99), comes(-98), comes(-97)], [false, false, false], "three taps before the first click");
  tap(-89, element);
  tap(-88, {});
  assert.deepEqual([comes(-89), comes(-88)], [true, false], "the first one tapped the button, and the second something else");
  tap(-79, {}, 2);
  tap(-78, element);
  assert.deepEqual([comes(-78), comes(-79, 2)], [true, false], "the finger went up first, and the mouse clicks first");
  tap(-69, {});
  assert.deepEqual([comes(-69), comes(-69)], [false, false], "a label clicks twice");
  for (let at = -59; at < -50; at++) tap(at, {});
  tap(-50, element);
  assert.equal(comes(-50), true);
  assert.equal(clicks("finger"), true, "a screen reader is not refused for what the right button did before");
  tap(-49, element, 3);
  down("finger", "accept", {}, { pointerId: 3 });
  assert.equal(comes(-49, 3), true, "whatever went down before that click came");
  tap(-48, {}, 3);
  down("finger", "accept", element, { pointerId: 3 });
  assert.equal(comes(-48, 3), false, "also if that is on the button");
});

test("where a click has a time of its own, each of several taps is refused all the same", (t) => {
  still(t);
  for (let i = 0; i < 3; i++) { down("finger", "accept", {}); up("finger"); }
  assert.deepEqual([clicks("finger"), clicks("finger"), clicks("finger"), clicks("finger")], [false, false, false, true]);
  // Safari names another pointer too, and a time of its own can be the one of a later press.
  for (let i = 0; i < 3; i++) { down("finger", "accept", {}, { pointerId: 0 }); fires("pointerup", { pointerId: 0, timeStamp: i - 9 }); }
  fires("click", { detail: 1, timeStamp: -7, pointerId: 1 });
  assert.equal(isOn(), false);
  assert.deepEqual([clicks("finger"), clicks("finger")], [false, false]);
});

test("a tap after a finger that only rested counts, also if iOS does not say that it went up", (t) => {
  still(t);
  const click = (pointerId: number) => { fires("click", { detail: 1, pointerId }); return meant.isMeant(element as unknown as HTMLElement, "finger", "accept"); };
  // It selected text, so no click came of it.
  down("finger", "accept", {}, { pointerId: 65 });
  up("finger", { pointerId: 65 });
  down("finger", "accept", element, { pointerId: 66 });
  assert.equal(click(66), true, "the selection goes, and with it the end of the tap");
  down("finger", "accept", element, { pointerId: 67 });
  up("finger", { pointerId: 67 });
  assert.equal(click(67), true);
  assert.equal(click(65), false, "if the one of the first finger comes after all, it is still its own");
  down("finger", "accept", {}, { pointerId: 68 });
  assert.equal(click(68), false, "it began on something else");
  for (const pointerId of [71, 72, 73]) { down("finger", "accept", pointerId === 71 ? element : {}, { pointerId }); up("finger", { pointerId }); }
  assert.deepEqual([click(71), click(72), click(73)], [true, false, false], "each names its own finger");
  down("finger", "accept", element, { pointerId: 74 });
  assert.deepEqual([click(74), clicks("finger")], [true, true], "that finger is over, so a screen reader counts");
});

test("the number of the mouse names nobody, because Safari also gives it to the click of a finger", (t) => {
  still(t);
  const click = () => { fires("click", { detail: 1, pointerId: 1 }); return meant.isMeant(element as unknown as HTMLElement, "finger", "accept"); };
  const finger = () => { down("finger", "accept", {}, { pointerId: 0 }); up("finger", { pointerId: 0 }); };
  down("finger");
  up("finger");
  finger();
  assert.equal(click(), false, "the right button was pressed here before, and gives no click");
  down("finger");
  finger();
  assert.equal(click(), false, "nobody heard that the mouse was let go here");
  up("finger");
  down("finger", "accept", {});
  up("finger");
  down("finger");
  assert.equal(click(), false, "the click of a press elsewhere came only after the next one went down here");
  assert.equal(ends("finger"), true);
  down("finger", "accept", element, { pointerId: 81 });
  up("finger", { pointerId: 81 });
  down("finger", "accept", {}, { pointerId: 82 });
  assert.equal(click(), false, "one finger only rested here, and of the next one nobody heard that it went up");
});

test("a finger of which nobody heard that it went up refuses one tap", (t) => {
  still(t);
  down("finger", "accept", {});
  assert.equal(clicks("finger"), false);
  assert.equal(clicks("finger"), true, "a screen reader");
  assert.equal(ends("finger"), false, "it is up only now");
});

test("a button that is no answer by itself takes a tap that began on it, a key and a screen reader", (t) => {
  still(t);
  fires("click", { detail: 1 });
  assert.equal(isOn(), true, "a screen reader");
  down("finger", "accept", {});
  up("finger");
  fires("click", { detail: 0 });
  assert.equal(isOn(), true, "a key needs no place, also between a tap and its click");
  fires("click", { detail: 1 });
  assert.equal(isOn(), false, "it began on something else");
});

/** A finger goes down beside the button, something happens, and the browser gives the tap to the button. It answers why that did not count. */
let means = "accept";
const tapsBeside = (meanwhile = () => {}, on: object = box, y = 95, x = 40) => {
  [under, means] = [on, "accept"];
  Object.assign(finger, { x, y });
  fires("pointerdown", { target: on, pointerId: 90, clientX: x, clientY: y });
  meanwhile();
  fires("pointerup", { pointerId: 90 });
  fires("click", { detail: 1, pointerId: 90 });
  const why = meant.misses(element as unknown as HTMLElement, "finger", means);
  button.y = 100;
  button.says = "Accept";
  delete button.dataset.moved;
  taking = [element, other];
  covers.clear();
  return why;
};
/** Something else that takes a tap. */
const another = (x: number, y: number, width = 80) => ({ ...other, contains(this: object, on: unknown) { return on === this; }, textContent: "No", getBoundingClientRect: () => at(x, y, width) });

test("a tap right beside the button counts, if nothing there takes a tap itself and nothing changed", (t) => {
  still(t);
  meant.stands(element as unknown as HTMLElement, () => means);
  assert.equal(tapsBeside(), undefined);
  for (const [x, y, where] of [[40, 84, "above"], [96, 115, "to the right"], [-16, 115, "to the left"]] as const) assert.equal(tapsBeside(undefined, box, y, x), undefined, `as far as a browser looks, ${where}`);
  for (const [x, y, where] of [[40, 83, "above"], [97, 115, "to the right"], [-17, 115, "to the left"]] as const) assert.equal(tapsBeside(undefined, box, y, x), "unclear", `farther than any browser looks, ${where}`);
  assert.deepEqual([tapsBeside(undefined, box, 89, 91), tapsBeside(undefined, box, 88, 92)], [undefined, "unclear"], "a corner is as far away as it looks");
  const below = (y: number) => tapsBeside(() => {}, box, y);
  other.getBoundingClientRect = () => at(0, 300);
  assert.deepEqual([below(146), below(147)], [undefined, "unclear"], "below");
  other.getBoundingClientRect = () => at(0, 130);
  assert.equal(tapsBeside(() => { button.y = 120; }), "changed", "it stood elsewhere");
  assert.equal(tapsBeside(() => { button.says = "Merge"; }), "changed", "it said something else");
  assert.equal(tapsBeside(() => { means = "another version"; }), "changed", "it did something else");
  assert.equal(tapsBeside(() => { under = element; }), "changed", "something lay over it and went");
  assert.equal(tapsBeside(undefined, new Box(true)), "unclear", "what takes a tap itself was meant itself");
  assert.equal(tapsBeside(() => { under = null; }, new Box(true)), "changed", "also if that is gone");
  button.dataset.moved = "";
  assert.equal(tapsBeside(() => { delete button.dataset.moved; }), "changed", "the page had just moved it as the finger went down");
  meant.stands(element as unknown as HTMLElement, () => undefined);
  assert.equal(tapsBeside(() => { meant.stands(element as unknown as HTMLElement, () => means); }), "changed", "it did nothing then");
  fires("pointerup", { pointerId: 91 });
  fires("click", { detail: 1, pointerId: 91 });
  assert.equal(meant.misses(element as unknown as HTMLElement, "finger", means), "unclear", "nobody saw where that one went down");
  under = new Box(true);
  Object.assign(finger, { x: 40, y: 115 });
  fires("pointerdown", { target: under, pointerId: 91, clientX: 40, clientY: 115 });
  fires("pointerup", { pointerId: 91 });
  fires("click", { detail: 1, pointerId: 91 });
  assert.equal(meant.misses(element as unknown as HTMLElement, "finger", means), "unclear", "it went down on the button, but the button heard nothing of it");
});

test("a tap beside the button does not count if its click can be the one of another finger", (t) => {
  still(t);
  meant.stands(element as unknown as HTMLElement, () => "accept");
  Object.assign(finger, { x: 40, y: 95 });
  under = box;
  /** A click that names nobody, at that height. */
  const why = (y = 95) => { fires("click", { detail: 1, pointerId: 1, clientX: 40, clientY: y }); return meant.misses(element as unknown as HTMLElement, "finger", "accept"); };
  const lifts = (pointerId: number, y: number) => fires("pointerup", { pointerId, clientX: 40, clientY: y });
  const beside = (pointerId: number) => { fires("pointerdown", { target: box, pointerId, clientX: 40, clientY: 95 }); lifts(pointerId, 95); };
  lifts(95, 115);
  beside(96);
  assert.deepEqual([why(115), why()], ["unclear", "unclear"], "nobody saw where the first one went down, and its click came first");
  lifts(95, 101);
  beside(96);
  assert.deepEqual([why(), why()], ["unclear", "unclear"], "both went up at about the same place");
  // A long rest of a finger on a text gives no click, and then it waits for one for good.
  lifts(95, 400);
  for (let i = 0; i < 2; i++) { beside(96); assert.equal(why(), undefined, "the other one went up far away"); }
});

test("only the answer that the reason for a refusal moved rests", (t) => {
  still(t);
  const second = { ...another(100, 100), dataset: {} as Record<string, string>, textContent: "Merge" };
  taking = [element, second];
  for (const one of [element, second]) meant.stands(one as unknown as HTMLElement, () => "accept");
  const why = (one: object) => {
    fires("pointerdown", { target: one, pointerId: 1 });
    meant.press(one as HTMLElement, "finger", "accept");
    up("finger");
    fires("click", { detail: 1 });
    return meant.misses(one as HTMLElement, "finger", "accept");
  };
  refuses(() => { second.getBoundingClientRect = () => at(0, 140); });
  assert.deepEqual([why(element), why(second)], [undefined, "changed"]);
  t.mock.timers.tick(500);
  assert.equal(why(second), undefined);
  page.news();
  button.y = 60;
  page.drawn();
  assert.equal(why(second), "changed", "news moves all of them, so the first one says it for all");
  t.mock.timers.tick(500);
  taking = [element, other];
});

test("a button that the reason for a refusal moved rests, and one that stayed does not", (t) => {
  still(t);
  meant.stands(element as unknown as HTMLElement, () => means);
  refuses(() => { button.y = 95; });
  assert.equal(isMoved(), false);
  refuses(() => { button.y = 74; });
  assert.equal(isMoved(), true);
  t.mock.timers.tick(400);
  // It moves once more, so it begins again.
  refuses(() => { button.y = 100; });
  t.mock.timers.tick(499);
  assert.equal(isMoved(), true);
  t.mock.timers.tick(1);
  assert.equal(isMoved(), false);
});

test("a tap between two that are about as near counts for none", (t) => {
  still(t);
  meant.stands(element as unknown as HTMLElement, () => means);
  /** The button ends at 80, and this one begins there. */
  const beside = (from: number, x: number, ready = (_one: object) => {}, y = 115) => {
    const one = another(from, 100);
    taking = [element, one];
    ready(one);
    return tapsBeside(undefined, box, y, x);
  };
  for (const x of [81, 83, 85]) assert.equal(beside(86, x), "unclear", `${x - 80} from the button and ${86 - x} from the other`);
  assert.deepEqual([beside(89, 81), beside(90, 81)], ["unclear", undefined], "the other has to be so much farther");
  assert.equal(beside(86, 83, undefined, 98), "unclear", "also between two round corners");
  assert.equal(beside(86, 83, (one) => covers.set(one, new Box())), undefined, "nobody aims at one that is covered");
  assert.equal(beside(86, 83, (one) => covers.set(one, Object.assign(new Box(), { from: 92 }))), "unclear", "its edge beside the finger is still in sight");
  assert.equal(beside(86, 83, (one) => covers.set(one, { contains: () => true })), "unclear", "one that is off lets the finger through to what is around it");
  assert.equal(beside(86, 83, (one) => Object.assign(one, { contains: () => true })), undefined, "what the button is in is no other one");
});

test("a tap beside the button does not count if anything around the finger came, went or moved", (t) => {
  still(t);
  meant.stands(element as unknown as HTMLElement, () => means);
  const place = { x: 40, y: 60 };
  const one = { ...another(0, 0), getBoundingClientRect: () => at(place.x, place.y) };
  const lies = (before: object[], after: object[]) => {
    taking = before;
    return tapsBeside(() => { taking = after; });
  };
  assert.equal(lies([element, one], [element]), "changed", "it went");
  assert.equal(lies([element], [element, one]), "changed", "it came");
  assert.equal(lies([one], [one, element]), "changed", "the button itself came");
  place.y = 50;
  taking = [element, one];
  assert.equal(tapsBeside(() => { place.y = 59; }), "changed", "it moved");
  place.y = 50;
  taking = [element, one];
  assert.equal(tapsBeside(() => { place.y = 51; }), undefined, "not so far that anybody would notice");
  taking = [element, one];
  assert.equal(tapsBeside(() => { one.textContent = "Not now"; }), "changed", "it says something else");
  taking = [element, { ...one, getBoundingClientRect: () => ({ ...at(0, 0, 0), height: 0, bottom: 0 }) }];
  button.y = 20;
  assert.equal(tapsBeside(undefined, box, 10, 5), undefined, "one that is not drawn has no place");
  covers.set(element, box);
  assert.equal(tapsBeside(() => { covers.clear(); }), "changed", "it lay over the button");
  for (const from of [101.5, 107]) {
    covers.set(element, Object.assign(new Box(), { below: from }));
    assert.equal(tapsBeside(() => { covers.clear(); }), "changed", "it lay over all but its edge");
    assert.equal(tapsBeside(() => { covers.set(element, Object.assign(new Box(), { below: from })); }), "changed", "it came over all but its edge");
  }
});

test("a tap beside the button does not count if the page scrolled during it", (t) => {
  still(t);
  meant.stands(element as unknown as HTMLElement, () => means);
  const scrolls = (by: number) => {
    Object.assign(button, { y: 100, scrolled: 0 });
    return tapsBeside(() => { Object.assign(button, { y: 100 - by, scrolled: by }); }, box, 91);
  };
  assert.deepEqual([scrolls(14), scrolls(-14), scrolls(9)], ["changed", "changed", "changed"]);
  assert.equal(scrolls(8), undefined, "not so far that anything else lies there");
});

test("a tap beside the button does not count if another one was as near when it began, or is when it ends", (t) => {
  still(t);
  meant.stands(element as unknown as HTMLElement, () => means);
  const place = { x: 0 };
  const one = { ...another(0, 0), getBoundingClientRect: () => at(place.x, 100) };
  /** The button ends at 80, and the finger is at 83. Neither way is so far that it counts as moved. */
  const goes = (from: number, to: number) => {
    taking = [element, one];
    place.x = from;
    return tapsBeside(() => { place.x = to; }, box, 115, 83);
  };
  assert.deepEqual([goes(86, 94), goes(94, 86), goes(94, 95)], ["unclear", "unclear", undefined]);
});

test("beside something that is no answer by itself it is the same", (t) => {
  still(t);
  const tap = (on: object, came = false) => {
    Object.assign(finger, { x: 40, y: 165 });
    under = came ? element : on;
    fires("pointerdown", { target: on, pointerId: 92, clientX: 40, clientY: 165 });
    fires("pointerup", { pointerId: 92 });
    fires("click", { detail: 1, pointerId: 92 });
    return missOf(other as unknown as HTMLElement);
  };
  assert.deepEqual([tap(box), tap(box, true), tap(new Box(true))], [undefined, "changed", "unclear"]);
  fires("click", { detail: 1, pointerId: 93 });
  assert.equal(missOf(other as unknown as HTMLElement), undefined, "a screen reader");
  /** A row of a list that rested as the finger went down, and not any more by the end. */
  const row = new Box(true);
  const list = { closest: (what: string) => (what === "[data-moved]" ? {} : null) };
  const { closest } = other;
  Object.assign(other, list);
  taking = [other];
  Object.assign(finger, { x: 40, y: 165 });
  under = box;
  fires("pointerdown", { target: box, pointerId: 94, clientX: 40, clientY: 165 });
  Object.assign(other, { closest });
  up("finger", { pointerId: 94 });
  fires("click", { detail: 1, pointerId: 94 });
  assert.equal(missOf(other as unknown as HTMLElement), "changed", "beside a row of a list that had just moved");
  for (const [rested, says] of [[true, "changed"], [false, undefined]] as const) {
    row.rests = rested;
    row.contains = () => true;
    fires("pointerdown", { target: row, pointerId: 94 });
    row.rests = false;
    up("finger", { pointerId: 94 });
    fires("click", { detail: 1, pointerId: 94 });
    assert.equal(missOf(row as unknown as HTMLElement), says, "the same on the row itself");
  }
  taking = [element, other];
});

test("a key that went down on another button says whether that one went", () => {
  const why = () => {
    down("key", "accept", beside);
    up("key");
    fires("click", { detail: 0 });
    return meant.misses(element as unknown as HTMLElement, "key", "accept");
  };
  assert.equal(why(), "unclear");
  beside.isConnected = false;
  assert.equal(why(), "changed");
  beside.isConnected = true;
});

test("what follows from a tap knows whether it began before a moment, and a screen reader's tap never did", (t) => {
  still(t);
  const click = (detail: number, more: object = {}) => fires("click", { detail, ...more });
  /** A menu makes the click for its row. */
  const itself = () => click(0, { isTrusted: false });
  up("key"); // Of the test before this one.
  t.mock.timers.tick(1);
  click(0);
  assert.equal(isBefore(time), false, "nothing went down");
  for (const by of ["finger", "key"] as const) {
    const detail = by === "finger" ? 1 : 0;
    down(by, null, element, { timeStamp: time });
    const moment = time += 400;
    up(by);
    itself();
    assert.equal(isBefore(moment), true, `a menu made the click as the ${by} went up`);
    click(detail);
    assert.equal(isBefore(moment), true, `the ${by} went down before it`);
    assert.equal(isBefore(moment - 400), false, `the ${by} went down at that moment`);
    down(by, null, element, { timeStamp: time });
    time += 400;
    up(by);
    click(detail);
    assert.equal(isBefore(moment), false, `the next one of the ${by} began after it`);
    t.mock.timers.tick(1000);
    click(0);
    assert.equal(isBefore(time), false, `the ${by} is over`);
    itself();
    assert.equal(isBefore(time), false, `software that taps by itself has nothing to do with the ${by}`);
  }
  // A busy page hears of it late.
  for (const by of ["finger", "key"] as const) {
    down(by, null, element, { timeStamp: time - 300 });
    up(by);
    click(by === "finger" ? 1 : 0);
    assert.equal(isBefore(time - 200), true, `the ${by} counts from when it went down, not from when the page heard of it`);
    t.mock.timers.tick(1000);
  }
  // Two went up before the first click comes, and for that one the menu makes the click of its row.
  const [first, second] = [{ pointerId: 1, timeStamp: time }, { pointerId: 2, timeStamp: time + 400 }];
  for (const one of [first, second]) down("finger", null, element, one);
  for (const one of [first, second]) up("finger", one);
  click(1, first);
  itself();
  assert.equal(isBefore(time + 200), true, "that of the first began before it");
  click(1, second);
  itself();
  assert.equal(isBefore(time + 200), false, "that of the second did not");
  up("finger");
  click(1);
  assert.equal(isBefore(0), true, "the page did not see where or when it went down");
});
