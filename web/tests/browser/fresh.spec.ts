// Guards nothing
import type { Page } from "@playwright/test";
import { expect, MOST, test } from "./orchard.ts";

// One worker plays all tests of a kind in one page, see `staysAsItWas`. Each of these leaves something, and the one after it
// must find none. So these run in this order in one worker, also where one fails.
test.describe.configure({ mode: "default" });

const allowed = (page: Page) => page.evaluate(async () => (await navigator.permissions.query({ name: "clipboard-read" as PermissionName })).state);
const held = async (page: Page) => {
  await page.evaluate(() => addEventListener("keydown", (event) => Object.assign(window, { held: event.shiftKey }), { once: true }));
  await page.keyboard.press("a");
  return page.evaluate(() => (window as { held?: boolean }).held);
};
/** Where the mouse presses if nobody moved it. */
const mouse = async (page: Page) => {
  await page.evaluate(() => addEventListener("mousedown", ({ clientX, clientY }) => Object.assign(window, { pressed: [clientX, clientY] }), { once: true, capture: true }));
  await page.mouse.down();
  await page.mouse.up();
  return page.evaluate(() => (window as { pressed?: number[] }).pressed);
};
const large = (page: Page) => page.evaluate(() => {
  const one = document.body.appendChild(document.createElement("i"));
  one.style.fontSize = "medium";
  const size = getComputedStyle(one).fontSize;
  one.remove();
  return size;
});
const state = async (page: Page) => ({
  allowed: await allowed(page), size: await large(page), shift: await held(page), mouse: await mouse(page), steps: await page.evaluate(() => history.length < 10),
  kept: await page.evaluate(() => Object.keys(localStorage)), mark: await page.evaluate(() => "mark" in window), tabs: page.context().pages().length,
  dark: await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches), cookies: (await page.context().cookies()).length,
  name: await page.evaluate(() => window.name),
});
const NEW = { allowed: "prompt", size: "16px", shift: false, mouse: [0, 0], steps: true, kept: [], mark: false, tabs: 1, dark: false, cookies: 0, name: "" };

test("the page of a test begins like a new one", async ({ page, orchard }) => {
  await page.goto(orchard.url);
  expect(await state(page)).toEqual(NEW);
});

const LEAVES: Record<string, (page: Page) => Promise<unknown>> = {
  "a permission": (page) => page.context().grantPermissions(["clipboard-read"]),
  "larger letters": async (page) => (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } }),
  "a key that is down": (page) => page.keyboard.down("Shift"),
  "the mouse somewhere": (page) => page.mouse.move(100, 200),
  "a full history": (page) => page.evaluate(() => { for (let i = 0; i < 60; i++) history.pushState(null, "", `#/${i}`); }),
  "a page that is still on its way": async (page) => {
    await page.route("**/never", () => {});
    await Promise.all([page.waitForRequest("**/never"), page.evaluate(() => { location.href = "/never"; })]);
  },
  "a step back that has not ended": async (page) => {
    await page.goto(new URL("/?other", page.url()).href);
    await page.route("**/*", () => {});
    await Promise.all([page.waitForRequest("**/*"), page.evaluate(() => history.back())]);
  },
  "scripts, a size and colors": async (page) => {
    await page.addInitScript(() => Object.assign(window, { mark: true }));
    await page.setViewportSize({ width: 500, height: 500 });
    await page.emulateMedia({ colorScheme: "dark" });
  },
  // Only a page that is thrown away loses its name.
  "a page with another tab": async (page) => {
    await page.evaluate(() => { window.name = "old"; });
    await page.context().newPage();
  },
  "a page whose other tab is closed": async (page) => {
    await page.evaluate(() => { window.name = "old"; });
    await (await page.context().newPage()).close();
  },
};
for (const [what, leave] of Object.entries(LEAVES)) {
  test(`a test that leaves ${what}`, async ({ page, orchard }) => {
    await orchard.open();
    await leave(page);
  });
  test(`${what} of the test before is gone`, async ({ page, orchard }) => {
    await page.goto(orchard.url);
    expect(await state(page)).toEqual(NEW);
    expect(await page.evaluate(() => innerWidth)).toBe(test.info().project.use.viewport!.width);
  });
}

// The name of a window is the one thing that stays in a page, so it can count.
for (let one = 1; one <= MOST + 2; one++) {
  test(`a page is thrown away before it gets large: test ${one}`, async ({ page, orchard }) => {
    await page.goto(orchard.url);
    expect(await page.evaluate(() => { window.name = String(Number(window.name) + 1); return Number(window.name); })).toBeLessThanOrEqual(MOST);
  });
}
