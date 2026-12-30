// Guards tap: whatever folds a part of the page opens it with one tap, also if the page moves it between the press and the release
import type { Locator, Page } from "@playwright/test";
import type { LogLine } from "../../src/api/types.ts";
import { chosen, expect, holdRequest, presses, sidebar, takeRow, test, type Orchard } from "./orchard.ts";

/** Presses it, lets the page move it away from under the finger, and lets go where it was. Nothing else takes a tap there. */
async function pressedAsItMoves(page: Page, one: Locator): Promise<void> {
  await one.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await one.boundingBox())!;
  const lift = await presses(page, { x: x + width / 2, y: y + height / 2 });
  // At the top of the model list an upward move would hide the whole button outside the scroller.
  await one.evaluate((el: HTMLElement) => {
    const by = el.offsetHeight + 4;
    Object.assign(el.style, { position: "relative", top: `${el.closest("[data-scroller]") ? by : -by}px`, zIndex: "9" });
  });
  await page.evaluate(() => { Object.assign(window, { heard: new Promise<void>((done) => addEventListener("click", () => setTimeout(done), { once: true })) }); });
  await lift();
  await page.evaluate(() => (window as unknown as { heard: Promise<void> }).heard);
}

/** A thread whose agent is at work and has done much already. */
const steps = ({ mock }: Orchard) => {
  const one = mock.threads.start({ text: "Think long about this", accountId: "acc-claude" });
  const at = new Date().toISOString();
  one.talk[0]!.at = new Date(Date.parse(at) - 1000).toISOString();
  mock.threads.reads(one);
  mock.world.logs.set(one.id, Array.from({ length: 28 }, (_, i): LogLine => ({ n: i + 1, run: 1, at, kind: "ran", text: `step ${i + 1}`, step: { id: `s${i}`, does: "command", state: "done" } })));
  return one.id;
};

/** When favorites come late the list opens folded. Unfolding it scrolls the heading to the top. */
async function allModels(page: Page, orchard: Orchard) {
  const favorites = holdRequest(orchard.mock, "GET", "/api/favorites");
  await orchard.open("tasks/t-logs");
  await chosen(page).click();
  const dialog = page.getByRole("dialog");
  const all = dialog.getByRole("button", { name: /^All models/ });
  await expect(all).toHaveAttribute("aria-expanded", "false");
  favorites.release();
  await expect(dialog).toContainText("No favorites yet.");
  await expect(all).toHaveAccessibleName(/^All models \(\d+\)/);
  await takeRow(all);
  await expect(all).toHaveAttribute("aria-expanded", "true");
  return { all, list: dialog.locator("[data-scroller]") };
}

test("All models stays open when the heading moves out of sight during the press", async ({ page, orchard }) => {
  const { all } = await allModels(page, orchard);
  await pressedAsItMoves(page, all);
  await expect(all).not.toBeInViewport();
  await expect(all).toHaveAttribute("aria-expanded", "true");
});

for (const [what, finds] of Object.entries<(page: Page, orchard: Orchard) => Promise<Locator>>({
  "a group of threads": async (page, orchard) => { steps(orchard); await orchard.open("settings"); return (await sidebar(page)).locator("button[data-fold='threads working']"); },
  "a project": async (page, orchard) => { await orchard.open("settings"); return (await sidebar(page)).getByRole("button", { name: "Tasks of Orchard" }); },
  "more tasks": async (page, orchard) => { await orchard.open("settings"); return (await sidebar(page)).locator("button[data-fold=prj-orchard]"); },
  "what is over": async (page, orchard) => { await orchard.open("work"); return page.getByRole("main").getByRole("button", { name: "1 done" }); },
  "all models": async (page, orchard) => {
    const { all, list } = await allModels(page, orchard);
    // Leave room for the heading to move up without disappearing behind the top of the list.
    await list.evaluate((el) => el.scrollTo({ top: 0 }));
    return all;
  },
  "earlier steps": async (page, orchard) => { await orchard.open(`threads/${steps(orchard)}`); return page.getByRole("log").getByRole("button", { name: /^(Show|Hide) \d+ earlier steps$/ }); },
})) test(`one tap folds or unfolds it, also if the page moves it meanwhile: ${what}`, async ({ page, orchard }) => {
  const fold = await finds(page, orchard);
  const was = await fold.getAttribute("aria-expanded");
  await pressedAsItMoves(page, fold);
  await expect(fold).toHaveAttribute("aria-expanded", was === "true" ? "false" : "true");
  // At rest it counts once as well.
  await fold.evaluate((el) => el.removeAttribute("style"));
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", was!);
});

test("a button that opens a list over the page does not open it once it has moved away", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const opens = chosen(page);
  await expect(opens).toHaveAttribute("aria-haspopup", "dialog");
  await pressedAsItMoves(page, opens);
  await expect(opens).toHaveAttribute("aria-expanded", "false");
});

for (const [what, events] of Object.entries<[kind: string, finger: number][]>({
  "another finger that goes up, slides away or clicks": [["pointerdown", 1], ["pointerdown", 2], ["pointerup", 1], ["pointercancel", 1], ["pointermove", 1], ["click", 1]],
  "the press before it": [["pointerdown", 2], ["pointerup", 2], ["pointerdown", 2]],
})) test(`panels hear nothing of a press on a heading until that ends: ${what} does not end it`, async ({ page, orchard }) => {
  await orchard.open("work");
  const fold = page.getByRole("main").getByRole("button", { name: "1 done" });
  const isHeld = () => page.evaluate(() => document.documentElement.hasAttribute("data-heading-pressed"));
  const was = await fold.getAttribute("aria-expanded");
  const left = await fold.evaluate((el, events) => events.map(([kind, pointerId]) => {
    (kind === "click" ? document.body : el).dispatchEvent(new PointerEvent(kind, { bubbles: true, pointerId, detail: 1, buttons: kind === "pointerdown" ? 1 : 0 }));
    return document.documentElement.hasAttribute("data-heading-pressed");
  }), events);
  expect(left).toEqual(events.map(() => true));
  // The page waits half a second for the click of a press that ended.
  await page.waitForTimeout(700);
  expect(await isHeld()).toBe(true);
  await fold.dispatchEvent("pointerup", { pointerId: 2 });
  await expect.poll(isHeld).toBe(false);
  await expect(fold).toHaveAttribute("aria-expanded", was!);
});

test("a click on the heading ends its press, also if nobody heard that the finger went up", async ({ page, orchard }) => {
  await orchard.open("work");
  const left = await page.getByRole("main").getByRole("button", { name: "1 done" }).evaluate((el) => {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 2, buttons: 1 }));
    el.dispatchEvent(new PointerEvent("click", { bubbles: true, pointerId: 1, detail: 1 }));
    return document.documentElement.hasAttribute("data-heading-pressed");
  });
  expect(left).toBe(false);
});

test("a press that the browser ended, for example because the owner scrolled, folds nothing later", async ({ page, orchard }) => {
  await orchard.open("work");
  const fold = page.getByRole("main").getByRole("button", { name: "1 done" });
  const was = await fold.getAttribute("aria-expanded");
  // Out of sight nothing folds anyway.
  await fold.scrollIntoViewIfNeeded();
  /** Whether a click right where the press was folds it, once it has moved away from there. */
  const folds = (ends: string) => fold.evaluate((el, ends) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    const place = { bubbles: true, pointerId: 2, clientX: x + width / 2, clientY: y + height / 2 };
    el.dispatchEvent(new PointerEvent("pointerdown", { ...place, buttons: 1 }));
    el.dispatchEvent(new PointerEvent(ends, place));
    Object.assign(el.style, { position: "relative", top: `-${height + 4}px`, zIndex: "9" });
    document.body.dispatchEvent(new PointerEvent("click", { ...place, detail: 1 }));
    el.removeAttribute("style");
  }, ends);
  // A move without a button says that it was let go outside of the window.
  for (const ends of ["pointercancel", "pointermove"]) {
    await folds(ends);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(fold, ends).toHaveAttribute("aria-expanded", was!);
  }
  await folds("pointerup");
  await expect(fold).toHaveAttribute("aria-expanded", was === "true" ? "false" : "true");
});
