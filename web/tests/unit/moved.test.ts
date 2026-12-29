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
  /** The owner taps or types. */
  own: () => {},
};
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

let vite: ViteDevServer;
let isNew: typeof import("../../src/ui/moved.ts").isNew;
let isMoved: () => boolean;
let time = 10_000;
before(async () => {
  Object.assign(globalThis, {
    standIns: {
      useRef: (current: unknown) => ({ current }),
      useEffect: (effect: () => void) => effect(),
      useLayoutEffect: (effect: () => () => void) => {
        let end = effect();
        replace = () => { end(); end = effect(); };
        alone = () => { end = effect(); };
      },
      useHost: () => ({ subscribe: (hears: (isNews?: boolean) => void) => ((page.news = hears), () => {}) }),
    },
    addEventListener: (_: string, hears: () => void) => (page.own = hears),
    requestAnimationFrame: (draws: () => void) => ((page.drawn = draws), 1),
    cancelAnimationFrame: () => {},
  });
  vite = await pageLoader({
    name: "stand-ins",
    enforce: "pre",
    transform: (code, file) => (!file.endsWith("/moved.ts") ? undefined
      : `const { useRef, useEffect, useLayoutEffect, useHost } = globalThis.standIns;\n${code.replace(/^import .* from "(react|\.\/use\.ts)";$/gm, "")}`),
  });
  const { useMoved, ...its } = (await vite.ssrLoadModule("/src/ui/moved.ts")) as typeof import("../../src/ui/moved.ts");
  isNew = its.isNew;
  isMoved = useMoved({ current: element as unknown as HTMLElement });
});
before(() => { performance.now = () => time; });
after(() => vite.close());
beforeEach(() => {
  Object.assign(button, { y: 100, scrolled: 0, says: "Accept", inBar: false });
  time += 10_000;
  delete button.dataset.moved;
  delete button.dataset.new;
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
  page.news();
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
  button.inBar = true;
  alone();
  assert.equal(isMoved(), true);
  t.mock.timers.tick(500);
});

test("news right behind a key are news all the same", (t) => {
  still(t);
  page.own();
  page.news(true);
  button.says = "Queue";
  page.drawn();
  assert.equal(isNew(element as unknown as HTMLElement), true);
  t.mock.timers.tick(500);
  page.own();
  page.news(true);
  replace();
  assert.equal(isNew(element as unknown as HTMLElement), true);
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
