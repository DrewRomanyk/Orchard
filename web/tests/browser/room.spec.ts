// Guards data: what somebody types goes on in the same field, and none of it is lost
import type { Locator, Page } from "@playwright/test";
import type { LogLine } from "../../src/api/types.ts";
import { doing, expect, test, type Orchard } from "./orchard.ts";

// The window gets wide enough for a panel beside the page, or too narrow for both.

const [WIDE, NARROW, SMALL] = [1300, 900, 360];
const WAYS = ["moved as it is", "taken out and put in"] as const;
/** Safari can only take it out and put it in, and this makes Chrome do the same. */
const goes = async (page: Page, how: (typeof WAYS)[number]) => {
  if (how !== "moved as it is") await page.evaluate(() => { Reflect.deleteProperty(Element.prototype, "moveBefore"); });
};
const lead = (page: Page) => page.getByRole("textbox", { name: "Write to the Lead" });
const wide = (page: Page, width: number) => page.setViewportSize({ width, height: 800 });
/** Whether it is beside the page by now, or in its place. */
const stands = (page: Page, width: number) => expect(page.locator("[data-panel]")).toHaveCount(width === WIDE ? 1 : 0);

/** The title of the page takes the focus as it opens, also from a button. */
const opened = (page: Page) => expect(page.locator("#main h1").first()).toBeFocused();
/** Long enough for the page to see where somebody reads. */
const reads = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 150)))));

for (const [from, to] of [[NARROW, WIDE], [WIDE, NARROW], [SMALL, WIDE], [WIDE, SMALL]] as const) {
  for (const how of WAYS) {
    test(`whoever writes in a panel goes on at the same place in the same field, from ${from} to ${to}, ${how}`, async ({ page, orchard }) => {
      await wide(page, from);
      await orchard.open("tasks/t-logs?panel=lead.prj-orchard");
      await goes(page, how);
      const field = lead(page);
      await field.click();
      await page.keyboard.type("one three");
      for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
      const same = await field.elementHandle();
      await field.evaluate((el) => el.addEventListener("blur", () => { el.dataset.left = "yes"; }));
      await wide(page, to);
      await stands(page, to);
      await expect(field).toBeFocused();
      // A browser that can move it does not even leave the field, which would end the word that an input method is in.
      if (how === "moved as it is") expect(await field.getAttribute("data-left")).toBeNull();
      await page.keyboard.type("two ");
      await expect(field).toHaveValue("one two three");
      expect(await field.evaluate((now, was) => now === was, same)).toBe(true);
      await expect(field).toBeInViewport();
      // And back again.
      await wide(page, from);
      await stands(page, from);
      await page.keyboard.type("and a half ");
      await expect(field).toHaveValue("one two and a half three");
      // Escape still belongs to the panel, and nothing of it is left behind.
      await page.keyboard.press("Escape");
      await expect(field).toHaveCount(0);
      expect(await page.evaluate(() => document.querySelectorAll("body > .contents").length)).toBe(0);
    });
  }
}

for (const how of WAYS) test(`another field in a panel stays the same too, with what is selected in it, ${how}`, async ({ page, orchard }) => {
  await wide(page, WIDE);
  await orchard.open("tasks/t-logs?panel=do.t-logs.initiative");
  await goes(page, how);
  const name = doing(page).getByLabel("Name");
  await name.fill("Logs that people read");
  await name.evaluate((el: HTMLInputElement) => el.setSelectionRange(5, 16, "backward"));
  await expect(name).toBeFocused();
  await wide(page, NARROW);
  await stands(page, NARROW);
  await expect(name).toBeFocused();
  expect(await name.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd, el.selectionDirection])).toEqual([5, 16, "backward"]);
  await wide(page, WIDE);
  await stands(page, WIDE);
  await page.keyboard.type("all can");
  await expect(name).toHaveValue("Logs all can read");
});

for (const how of WAYS) test(`a field far down in a panel is still seen after the move, ${how}`, async ({ page, orchard }) => {
  const low = (width: number) => page.setViewportSize({ width, height: 300 });
  await low(WIDE);
  await orchard.open("tasks/t-logs?panel=do.t-logs.initiative");
  await goes(page, how);
  const last = doing(page).getByRole("textbox").last();
  await last.focus();
  // At the lower edge, and in place of the page there are two bars more above it.
  await last.evaluate((el) => el.scrollIntoView({ block: "end" }));
  await expect(last).toBeInViewport({ ratio: 1 });
  for (const width of [NARROW, WIDE]) {
    await reads(page);
    await low(width);
    await stands(page, width);
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: 1 });
  }
  // It would not be seen from the top, so this has something to notice.
  await page.locator("[data-panel] [role=tabpanel]").evaluate((el) => el.scrollTo(0, 0));
  await expect(last).not.toBeInViewport({ ratio: 1 });
});

test("whoever is on a button of the panel stays on it once the panel has the page's place", async ({ page, orchard }) => {
  await wide(page, WIDE);
  await orchard.open("tasks/t-logs?panel=do.t-logs.initiative");
  await opened(page);
  const button = doing(page).getByRole("button").last();
  await button.focus();
  await wide(page, NARROW);
  await stands(page, NARROW);
  await expect(page.locator("[role=tabpanel] h1")).toBeVisible();
  await expect(button).toBeFocused();
});

test("whoever was on the page finds the title of the panel once it has the page's place", async ({ page, orchard }) => {
  await wide(page, WIDE);
  await orchard.open("tasks/t-logs?panel=task.t-logs");
  await opened(page);
  await page.locator("#more").focus();
  await wide(page, NARROW);
  await expect(page.locator("#main h1").first()).toBeFocused();
  await expect(page.locator("[role=tabpanel] h1")).toBeFocused();
});

test("whoever is on a tab finds the title of the panel once the tabs are drawn anew", async ({ page, orchard }) => {
  await wide(page, WIDE);
  await orchard.open("tasks/t-logs?panel=task.t-logs");
  await opened(page);
  await page.getByRole("tab", { selected: true }).focus();
  await wide(page, NARROW);
  await stands(page, NARROW);
  await expect(page.locator("[role=tabpanel] h1")).toBeFocused();
});

for (const how of WAYS) test(`a question in a panel stays open with its words, and stands at its button again, ${how}`, async ({ page, orchard }) => {
  await wide(page, WIDE);
  orchard.mock.artifacts.fill();
  await orchard.open("tasks/t-pays?panel=artifact.t-pays.art-pull");
  await goes(page, how);
  await page.getByText(/^All actions and permissions/).click();
  const button = page.getByRole("button", { name: "Write a comment…" });
  const at = await button.elementHandle();
  await button.click();
  const question = page.getByRole("dialog");
  const field = question.getByLabel("Text", { exact: true });
  await field.fill("My own words.");
  for (const width of [NARROW, WIDE]) {
    await wide(page, width);
    await stands(page, width);
    await expect(field).toHaveValue("My own words.");
    await expect(field).toBeFocused();
    await expect.poll(() => question.evaluate((el, at) => {
      const [it, its] = [el.getBoundingClientRect(), at!.getBoundingClientRect()];
      return Math.min(Math.abs(it.top - its.bottom), Math.abs(its.top - it.bottom)) < 20 && Math.abs(it.right - its.right) < 20;
    }, at)).toBe(true);
  }
});

for (const width of [NARROW, SMALL]) test(`going back to another tab of the same step gives its title the focus, ${width} wide`, async ({ page, orchard }) => {
  await wide(page, width);
  await orchard.open("tasks/t-pays?panel=changes.t-pays.t-pays-build");
  const title = page.locator("[role=tabpanel] h1");
  await expect(title).toHaveText(/^Changes/);
  await expect(title).toBeFocused();
  await page.evaluate(() => { location.hash = location.hash.replace("changes.", "checks."); });
  await expect(title).toHaveText(/^Checks/);
  await expect(title).toBeFocused();
  await page.locator("[role=tabpanel] button, [role=tabpanel] a, [role=tabpanel] summary").first().focus();
  await page.goBack();
  await expect(title).toHaveText(/^Changes/);
  await expect(title).toBeFocused();
});

/** A thread in a panel whose agent said this much, and its words that stand below the title of the panel. */
const long = async (page: Page, { mock, open }: Orchard, texts: string[]) => {
  const one = mock.threads.start({ text: "Think long about this", accountId: "acc-claude" });
  const at = new Date().toISOString();
  one.talk[0]!.at = new Date(Date.parse(at) - 1000).toISOString();
  mock.threads.reads(one);
  mock.world.logs.set(one.id, texts.map((text, i): LogLine => ({ n: i + 1, run: 1, at, kind: "said", text })));
  await wide(page, WIDE);
  await open(`tasks/t-logs?panel=thread.${one.id}`);
};
const THOUGHTS = Array.from({ length: 120 }, (_, i) => `Thought ${i + 1}. ${"It has some words. ".repeat(12)}`);
/** How far below the title of the panel this begins. */
const below = (one: Locator) => one.evaluate((el) => Math.round(el.getBoundingClientRect().top - document.querySelector("[data-slot=panel-title]")!.getBoundingClientRect().bottom));

for (const how of WAYS) for (const thought of [80, 110]) test(`whoever reads further up in a thread goes on reading there, at ${thought}, ${how}`, async ({ page, orchard }) => {
  await long(page, orchard, THOUGHTS);
  await goes(page, how);
  await expect(page.getByText("Thought 120.")).toBeInViewport();
  // Near the end, a wider window can make the page so short that it stands at its end. Safari tells of that scrolling before it tells of the room, and this does it in Chrome.
  if (thought === 110) await page.evaluate(() => addEventListener("resize", () => { if (scrollY > 0) document.dispatchEvent(new Event("scroll")); }));
  const read = page.getByText(`Thought ${thought}.`);
  const panel = page.locator("[data-panel] [role=tabpanel]");
  // Only what is near is drawn.
  await expect(async () => { await panel.evaluate((el) => el.scrollBy(0, -800)); expect(await read.count()).toBe(1); }).toPass({ intervals: [50] });
  await panel.evaluate((el, by) => el.scrollBy(0, by), await below(read) - 10);
  await expect.poll(() => below(read)).toBeLessThan(12);
  for (const width of [NARROW, WIDE, SMALL, WIDE]) {
    await reads(page);
    await wide(page, width);
    await stands(page, width);
    await expect.poll(async () => Math.abs(await below(read) - 10)).toBeLessThan(4);
    await expect(page.getByRole("button", { name: "Latest" })).toBeVisible();
  }
});

for (const how of WAYS) test(`whoever scrolled away from what has the focus is not led back to it, ${how}`, async ({ page, orchard }) => {
  await long(page, orchard, THOUGHTS);
  await goes(page, how);
  await expect(page.getByText("Thought 120.")).toBeInViewport();
  // Something in the thread itself, because the field below it is always in sight.
  await page.getByText("Thought 118.").evaluate((el: HTMLElement) => { el.tabIndex = -1; el.focus({ preventScroll: true }); });
  await page.locator("[data-panel] [role=tabpanel]").evaluate((el) => el.scrollBy(0, -1200));
  await reads(page);
  // What begins first below the title.
  const first = () => page.getByRole("log").evaluate((log) => {
    const edge = document.querySelector("[data-slot=panel-title]")!.getBoundingClientRect().bottom;
    return [...log.querySelectorAll(".inert")].find((el) => el.getBoundingClientRect().top >= edge - 4)!.textContent!.slice(0, 12);
  });
  const read = page.getByText(await first());
  const was = await below(read);
  await wide(page, NARROW);
  await stands(page, NARROW);
  await expect.poll(async () => Math.abs(await below(read) - was)).toBeLessThan(4);
  await expect(page.getByText("Thought 118.")).toBeFocused();
});

for (const how of WAYS) test(`whoever is at the end of a thread stays there, ${how}`, async ({ page, orchard }) => {
  await long(page, orchard, THOUGHTS);
  await goes(page, how);
  await expect(page.getByText("Thought 120.")).toBeInViewport();
  for (const width of [NARROW, WIDE]) {
    await reads(page);
    await wide(page, width);
    await stands(page, width);
    await expect(page.getByText("Thought 120.")).toBeInViewport();
    await expect(page.getByRole("button", { name: "Latest" })).toHaveCount(0);
  }
});

test("whoever is at the top of a panel sees what comes there", async ({ page, orchard }) => {
  await page.setViewportSize({ width: WIDE, height: 300 });
  await orchard.open("tasks/t-logs?panel=do.t-logs.initiative");
  const panel = page.locator("[data-panel] [role=tabpanel]");
  await expect(doing(page)).toBeVisible();
  for (const to of [200, 0]) {
    await panel.evaluate((el, to) => el.scrollTo(0, to), to);
    await reads(page);
  }
  await page.locator("[data-slot=panel-title]").evaluate((el) => {
    const comes = document.createElement("p");
    comes.style.height = "200px";
    el.after(comes);
  });
  await page.setViewportSize({ width: NARROW, height: 300 });
  await stands(page, NARROW);
  await reads(page);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test("whoever reads in one long paragraph stays about there", async ({ page, orchard }) => {
  await long(page, orchard, [Array.from({ length: 3000 }, (_, i) => `w${i}`).join(" ")]);
  const said = page.getByText("w1500 ");
  await expect(said).toBeVisible();
  const panel = page.locator("[data-panel] [role=tabpanel]");
  const share = () => said.evaluate((el) => { const { top, height } = el.getBoundingClientRect(); return (document.querySelector("[data-slot=panel-title]")!.getBoundingClientRect().bottom - top) / height; });
  await expect(async () => { await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight / 2)); await reads(page); expect(await share()).toBeLessThan(0.7); }).toPass();
  const was = await share();
  expect(was).toBeGreaterThan(0.2);
  for (const width of [NARROW, WIDE]) {
    await reads(page);
    await wide(page, width);
    await stands(page, width);
    await expect.poll(async () => Math.abs(await share() - was)).toBeLessThan(0.03);
  }
});

test("a page that shows itself what its panel showed keeps the focus and its name", async ({ page, orchard }) => {
  await wide(page, WIDE);
  await orchard.open("packs/flow-build");
  const lanes = page.getByRole("list", { name: /^Phases of / });
  const card = (name: string) => lanes.getByRole("link", { name: new RegExp(`^${name}.*agent`, "i") });
  await card("Build").click();
  await expect(page.getByRole("complementary", { name: "A part of a workflow" })).toBeVisible();
  await card("Review").focus();
  await wide(page, NARROW);
  await stands(page, NARROW);
  await expect(lanes.getByRole("region", { name: "Build", exact: true })).toBeVisible();
  await expect(card("Review")).toBeFocused();
  await expect(page).toHaveTitle(/Build and review · Orchard$/);
  await wide(page, WIDE);
  await stands(page, WIDE);
  await expect(card("Review")).toBeFocused();
  await expect(page).toHaveTitle(/Build and review · Orchard$/);
  expect(await page.evaluate(() => document.querySelectorAll("body > .contents").length)).toBe(0);
});

test("whoever is in what the page showed itself is in the panel once there is room", async ({ page, orchard }) => {
  await wide(page, NARROW);
  await orchard.open("packs/flow-build");
  const lanes = page.getByRole("list", { name: /^Phases of / });
  await lanes.getByRole("link", { name: /^Build.*agent/i }).click();
  const inside = lanes.getByRole("region", { name: "Build", exact: true }).locator("summary", { hasText: "implement" });
  await inside.focus();
  await expect(inside).toBeFocused();
  await wide(page, WIDE);
  await stands(page, WIDE);
  await expect(page.locator("[data-panel]")).toBeFocused();
});
