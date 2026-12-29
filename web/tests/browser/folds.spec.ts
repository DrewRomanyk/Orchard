// Guards tap: whatever folds a part of the page opens it with one tap, also if the page moves it between the press and the release
import type { Locator, Page } from "@playwright/test";
import type { LogLine } from "../../src/api/types.ts";
import { chosen, expect, picker, presses, sidebar, test, type Orchard } from "./orchard.ts";

/** Presses it, lets the page move it away from under the finger, and lets go where it was. Nothing else takes a tap there. */
async function pressedAsItMoves(page: Page, one: Locator): Promise<void> {
  await one.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await one.boundingBox())!;
  const lift = await presses(page, { x: x + width / 2, y: y + height / 2 });
  await one.evaluate((el: HTMLElement) => { Object.assign(el.style, { position: "relative", top: `-${el.offsetHeight + 4}px`, zIndex: "9" }); });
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

for (const [what, finds] of Object.entries<(page: Page, orchard: Orchard) => Promise<Locator>>({
  "a group of threads": async (page, orchard) => { steps(orchard); await orchard.open("settings"); return (await sidebar(page)).locator("button[data-fold='threads working']"); },
  "a project": async (page, orchard) => { await orchard.open("settings"); return (await sidebar(page)).getByRole("button", { name: "Tasks of Orchard" }); },
  "more tasks": async (page, orchard) => { await orchard.open("settings"); return (await sidebar(page)).locator("button[data-fold=prj-orchard]"); },
  "what is over": async (page, orchard) => { await orchard.open("work"); return page.getByRole("main").getByRole("button", { name: "1 done" }); },
  "all models": async (page, orchard) => { await orchard.open("tasks/t-logs"); return (await picker(page)).getByRole("button", { name: /^All models/ }); },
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

test("a second finger that went up does not end the next press on a heading", async ({ page, orchard }) => {
  await orchard.open("work");
  const fold = page.getByRole("main").getByRole("button", { name: "1 done" });
  const isHeld = () => page.evaluate(() => document.documentElement.hasAttribute("data-heading-pressed"));
  await fold.evaluate((el) => {
    const tells = (kind: string) => el.dispatchEvent(new PointerEvent(kind, { bubbles: true, buttons: kind === "pointerdown" ? 1 : 0 }));
    ["pointerdown", "pointerup", "pointerup", "pointerdown"].forEach(tells);
  });
  // The page waits half a second for the click of a press that ended.
  await page.waitForTimeout(700);
  expect(await isHeld()).toBe(true);
  await fold.dispatchEvent("pointerup");
  await expect.poll(isHeld).toBe(false);
});
