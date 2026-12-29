// Guards nothing
import type { Page } from "@playwright/test";
import { many } from "../../mock/many.ts";
import { audit, expect, sidebar, test } from "./orchard.ts";

const phone = () => test.info().project.name === "phone";
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const search = (page: Page) => page.getByRole("dialog", { name: "Search" });

for (const colorScheme of ["light", "dark"] as const) {
  test(`the search can be read, named and touched, ${colorScheme}`, async ({ page, orchard }) => {
    many(orchard.mock);
    await page.emulateMedia({ colorScheme });
    await orchard.open("settings");
    await expect(title(page)).toHaveText("Settings");
    const font = await title(page).evaluate((el) => getComputedStyle(el).fontFamily);
    await page.keyboard.press("ControlOrMeta+k");
    await expect(search(page)).toHaveCSS("opacity", "1");
    await expect(page.getByRole("option").first()).toBeVisible();
    // It is drawn outside the frame, where the old screens' font holds.
    for (const part of [page.getByRole("option").first(), page.getByRole("combobox")]) await expect(part).toHaveCSS("font-family", font);
    await audit(page);
    await page.keyboard.type("project");
    await expect(page.getByRole("option", { name: "New project" })).toBeVisible();
    await audit(page);
  });
}

test("a task is found by its words and its project, and opened by keyboard", async ({ page, orchard }) => {
  await orchard.open("settings");
  await (await sidebar(page)).getByRole("button", { name: "Search" }).click();
  const field = page.getByRole("combobox", { name: "Search" });
  await expect(field).toBeFocused();
  await expect(page.getByRole("group", { name: "Needs you" }).getByRole("option")).toHaveCount(7);
  await page.keyboard.type("orchard index");
  await expect(page.getByRole("option")).toHaveText([/^Done: ORC-9 List every journey in one index\s*Orchard$/]);
  await page.keyboard.press("Enter");
  await expect(search(page)).toHaveCount(0);
  await expect(title(page)).toHaveText("List every journey in one index");
  await expect(title(page)).toBeFocused();
  await expect((await sidebar(page)).locator("a[aria-current]")).toBeInViewport();
  if (phone()) await page.keyboard.press("Escape");
  // Each search starts empty.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field).toHaveValue("");
});

test("Escape and the close button give the focus back, and the keys work while one is typing", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/new");
  const outcome = page.getByLabel("What should be done?");
  await outcome.fill("Nothing rings");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(search(page)).toBeVisible();
  await page.keyboard.type("no such thing");
  await expect(page.getByText("Nothing fits. Try fewer words.")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(search(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(search(page)).toHaveCount(0);
  await expect(outcome).toHaveValue("Nothing rings");
  await expect(outcome).toBeFocused();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("button", { name: "Close search" }).click();
  await expect(search(page)).toHaveCount(0);
  await expect(outcome).toBeFocused();
  if (!phone()) {
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Search", exact: true })).toBeFocused();
  } else {
    // The name of the form needs the room of the button, so there only the keys and the sidebar have the search.
    await expect(page.locator("header[data-frame]").getByRole("button", { name: "Search", exact: true })).toHaveCount(0);
    await page.goto(`${orchard.url}#/work`);
    const inBar = page.locator("header[data-frame]").getByRole("button", { name: "Search", exact: true });
    await inBar.click();
    await expect(page.getByRole("combobox", { name: "Search" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(inBar).toBeFocused();
    await (await sidebar(page)).getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByRole("combobox", { name: "Search" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: /^Open the sidebar/ })).toBeFocused();
  }
});

test("settings and new things are found too", async ({ page, orchard }) => {
  await orchard.open("tasks/t-council");
  await expect(title(page)).toHaveText("Say when a council is worth it");
  // One search right after the other: nothing of the last one is left.
  for (const [words, row, heading] of [["24 hours", "Time in 12 or 24 hours", "Settings"], ["bundles", "Workflows", "Workflows"], ["add task", "New task", "New task"]] as const) {
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type(words);
    await page.getByRole("option", { name: row }).click();
    await expect(title(page)).toHaveText(heading);
  }
  await expect(page).toHaveURL(/#\/projects\/prj-(pack|orchard)\/new$/);
});

test("twelve hundred tasks are searched while one types", async ({ page, orchard }) => {
  many(orchard.mock);
  await orchard.open("settings");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("予定");
  await expect(page.getByRole("group", { name: "Tasks, the first 20 of 240" }).getByRole("option")).toHaveCount(20);
  const list = page.locator("[data-slot=command-list]");
  // From the first row, the last one is one step away.
  await expect(list.getByRole("option").first()).toHaveAttribute("data-highlighted");
  await page.keyboard.press("ArrowUp");
  await expect(list.locator("[role=option][data-highlighted]")).toBeInViewport({ ratio: 1 });
  expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("the field has the focus before the next frame, so no letter is lost", async ({ page, orchard }) => {
  await orchard.open("settings");
  const focused = await page.evaluate(async () => {
    window.requestAnimationFrame = () => 0;
    const mac = /^(Mac|iP)/.test(navigator.platform);
    dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: mac, ctrlKey: !mac, cancelable: true }));
    await new Promise((done) => setTimeout(done, 20));
    return document.activeElement?.getAttribute("aria-label");
  });
  expect(focused).toBe("Search");
});
