import type { Locator } from "@playwright/test";
import { audit, expect, sidebar, test } from "./orchard.ts";

const face = (said: Locator) => said.locator("[data-lead]");

test("the Lead's face stands beside its words, and its eyes are open only while it asks for a decision", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.proposes();
  await orchard.open("projects/prj-orchard/proposal");
  const why = page.getByRole("group", { name: /^The Lead, with/ });
  await expect(face(why)).toHaveAttribute("data-lead", "asks");
  await audit(page);
  await page.getByRole("button", { name: "Accept all 3 tasks" }).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  await expect(face(why)).toHaveAttribute("data-lead", "says");

  mock.leadReplies("prj-orchard", "The export can wait.");
  await orchard.open("projects/prj-orchard/lead");
  await expect(face(page.getByRole("group", { name: /^The Lead, with/ }).filter({ hasText: "The export can wait." }))).toHaveAttribute("data-lead", "says");

  await orchard.open("tasks/t-aside");
  await expect(face(page.getByRole("group", { name: "The Lead asks" }))).toHaveAttribute("data-lead", "asks");
  await expect(face(page.getByRole("group", { name: "The worker asked it like this" }))).toHaveCount(0);
});

test("Orchard's sign keeps its colors with every theme, and each picture of it loads", async ({ page, orchard }) => {
  await orchard.open("settings/appearance");
  const color = async () => {
    const fill = await (await sidebar(page)).getByRole("link", { name: "Orchard", exact: true }).locator("svg path").first().evaluate((one) => getComputedStyle(one).fill);
    if (test.info().project.name === "phone") await page.keyboard.press("Escape");
    return fill;
  };
  const before = await color();
  await page.getByRole("radio", { name: "Stone" }).check();
  expect(await color()).toBe(before);
  for (const [path, size] of [["/tab.svg", undefined], ["/icon.svg", undefined], ["/icon.png", 512]] as const) {
    const wide = await page.evaluate(async (src) => {
      const picture = new Image();
      picture.src = src;
      await picture.decode();
      return picture.naturalWidth;
    }, path);
    expect(wide).toBeGreaterThan(0);
    if (size) expect(wide).toBe(size);
  }
  const linked = await page.evaluate(() => [...document.querySelectorAll<HTMLLinkElement>("link[rel$=icon]")].map((one) => new URL(one.href).pathname));
  expect(linked).toEqual(["/tab.svg", "/icon.png"]);
});
