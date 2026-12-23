import type { Page } from "@playwright/test";
import { expect, test } from "./orchard.ts";

// The browser's own text size, which also counts for the widths in the styles. Zoom only makes the window smaller.

const twice = async (page: Page) => (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
const only = (name: string) => test.skip(test.info().project.name !== name, `It is about the ${name}.`);

test("on a small phone with text twice as large, no page scrolls sideways", async ({ page, orchard }) => {
  only("phone");
  await twice(page);
  await orchard.open();
  for (const address of ["needs-you", "work", "tasks/t-late", "settings", "projects/prj-orchard/new"]) {
    await page.goto(`${orchard.url}#/${address}`);
    await expect(page.locator("#main h1")).toBeVisible();
    await expect(page.locator("#main [aria-busy=true]")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), address).toBeLessThanOrEqual(0);
  }
  const bar = page.locator("header[data-frame]");
  await expect(bar.getByRole("link", { name: "Orchard" })).toBeVisible();
  for (const button of await bar.locator("a, button").all()) {
    const { x, width, height } = (await button.boundingBox())!;
    expect(x + width).toBeLessThanOrEqual(360);
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
  }
});

test("with text twice as large, the bar does not cover what stands beside a task", async ({ page, orchard }) => {
  only("desktop");
  await twice(page);
  await page.setViewportSize({ width: 1024, height: 800 });
  await orchard.open("tasks/t-late?show=changes");
  const beside = page.getByRole("complementary");
  await expect(beside).toBeVisible();
  const covered = () => beside.evaluate((el) => {
    const { top, bottom } = el.getBoundingClientRect();
    const tab = el.querySelector("a, button")!.getBoundingClientRect();
    return { tab: !el.contains(document.elementFromPoint(tab.x + 5, tab.y + 5)), under: Math.max(0, document.querySelector("header[data-frame]")!.getBoundingClientRect().bottom - top), over: Math.max(0, bottom - innerHeight) };
  });
  for (const offline of [false, true]) {
    if (offline) {
      orchard.mock.stop();
      await expect(page.getByText("Orchard is not answering.")).toBeVisible();
    }
    await page.evaluate(() => scrollTo(0, 400));
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
    await expect.poll(covered).toEqual({ tab: false, under: 0, over: 0 });
  }
});
