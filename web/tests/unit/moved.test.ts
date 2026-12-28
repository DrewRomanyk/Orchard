import assert from "node:assert/strict";
import { after, before, beforeEach, test, type TestContext } from "node:test";
import type { ViteDevServer } from "vite";
import { pageLoader } from "./page.ts";

// Whether a real page moves a button is for the browser tests. Here is what follows from it, with a button that
// stands where a test says.

/** What the hook gets instead of React, the Host and the browser. */
const page = {
  /** The Host said something, and the page has not drawn it yet. */
  news: () => {},
  /** The page has drawn it. */
  drawn: () => {},
  /** The page itself changed something that it shows, such as a draft. */
  itself: () => {},
  /** The owner taps or types. */
  own: () => fires("input"),
};
const listeners: Record<string, ((event: object) => void)[]> = {};
const fires = (kind: string, event: object = {}) => listeners[kind]?.forEach((hears) => hears(event));
const button = { y: 100, scrolled: 0, says: "Accept", inBar: false, dataset: {} as Record<string, string> };
/** Two buttons are drawn one after the other: this ends the one there is, and another one comes in its place. */
let replace = () => {};
/** One is drawn where nothing went. */
let alone = () => {};
const element = {
  dataset: button.dataset,
  get textContent() { return button.says; },
  closest: () => (button.inBar ? {} : null),
  getBoundingClientRect: () => ({ x: 0, y: button.y, width: 80 }),
  parentElement: { scrollLeft: 0, get scrollTop() { return button.scrolled; }, parentElement: null },
};

/** Another answer to the same question, which stands and says the same here. */
const beside = Object.create(element) as typeof element;

let vite: ViteDevServer;
let meant: ReturnType<typeof import("../../src/ui/moved.ts")["useMoved"]>;
/** Something goes down on the button, or on something else, and what it does then. */
const down = (by: "finger" | "key", means: string | null = "accept", on: object = element) => {
  fires(by === "finger" ? "pointerdown" : "keydown", { target: on });
  if (on === element || on === beside) meant.press(on as unknown as HTMLElement, by, means ?? undefined);
};
/** It ends as a click on the button. */
const ends = (by: "finger" | "key", means = "accept") => {
  fires("click");
  return meant.isMeant(element as unknown as HTMLElement, by, means);
};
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
  });
  vite = await pageLoader({
    name: "stand-ins",
    enforce: "pre",
    transform: (code, file) => (!file.endsWith("/moved.ts") ? undefined
      : `const { useRef, useEffect, useLayoutEffect, useHost } = globalThis.standIns;\n${code.replace(/^import .* from "(react|\.\/use\.ts)";$/gm, "")}`),
  });
  const { useMoved, followPresses } = (await vite.ssrLoadModule("/src/ui/moved.ts")) as typeof import("../../src/ui/moved.ts");
  followPresses(host);
  meant = useMoved({ current: element as unknown as HTMLElement });
});
before(() => { performance.now = () => time; });
after(() => vite.close());
beforeEach(() => {
  Object.assign(button, { y: 100, scrolled: 0, says: "Accept", inBar: false });
  time += 10_000;
  delete button.dataset.moved;
  // Whatever the owner did in the test before is over.
  page.news();
  page.drawn();
});
const still = (t: TestContext) => t.mock.timers.enable({ apis: ["setTimeout"] });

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

test("a key and a screen reader need no place, but a key has to mean the same at its end", (t) => {
  still(t);
  page.news();
  button.y = 40;
  page.drawn();
  down("key");
  assert.equal(ends("key"), true, "right after the page moved it");
  down("key", "accept the older one");
  assert.equal(ends("key"), false, "it did something else when the key went down");
  down("key", null);
  assert.equal(ends("key"), false, "it was off");
  down("key", "accept", beside);
  assert.equal(ends("key"), false, "it went down on the button beside it");
  down("key", "accept the older one");
  fires("keydown", { target: element, repeat: true });
  assert.equal(ends("key"), false, "it is still the same press while it is held");
  assert.equal(ends("key"), true, "a screen reader presses no key");
  assert.equal(ends("finger"), false, "without a press nobody knows where it was meant to go");
  t.mock.timers.tick(500);
  assert.equal(ends("finger"), true, "some send a tap without any press");
  down("finger", "accept", {});
  fires("pointercancel");
  assert.equal(ends("finger"), true, "a finger that scrolled is over");
});
