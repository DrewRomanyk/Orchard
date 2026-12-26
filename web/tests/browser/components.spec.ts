import { readFileSync, readdirSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import { audit, expect, test as orchardTest, testComponents as test } from "./orchard.ts";

/** What one can open, how, and what is there then. */
const OPEN: Record<string, (page: Page) => Promise<Locator>> = {
  menu: async (page) => {
    await page.getByRole("button", { name: "Task", exact: true }).click();
    return page.getByRole("menu");
  },
  "menu with choices": async (page) => {
    await page.getByRole("button", { name: "Show" }).click();
    return page.getByRole("menu");
  },
  search: async (page) => {
    await page.getByRole("button", { name: "Search ⌘K" }).click();
    return page.getByRole("dialog", { name: "Search" });
  },
  dialog: async (page) => {
    await page.getByRole("button", { name: "Send it back" }).click();
    return page.getByRole("dialog", { name: "Send this result back?" });
  },
};

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });
    test("every component can be read, named and touched", async ({ page }) => audit(page));
    for (const [name, open] of Object.entries(OPEN)) {
      test(`an open ${name} can be read, named and touched`, async ({ page }) => {
        const what = await open(page);
        await expect(what).toBeVisible();
        await expect(what).toHaveCSS("opacity", "1");
        await audit(page);
        await page.keyboard.press("Escape");
        await expect(what).toBeHidden();
      });
    }
  });
}

/** The frame around the row one is on, and how far it stands out from what is behind the rows. */
const frame = (page: Page) => page.locator("[role][data-highlighted]").evaluate((row) => {
  const light = (color: string) => {
    const [r, g, b] = color.match(/[\d.]+/g)!.slice(0, 3).map((v) => (Number(v) / 255 <= 0.04045 ? Number(v) / 255 / 12.92 : ((Number(v) / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const { outlineStyle, outlineWidth, outlineColor } = getComputedStyle(row);
  const behind = getComputedStyle(row.closest("[data-slot$=content]")!).backgroundColor;
  const [a, b] = [light(outlineColor), light(behind)].sort((x, y) => y - x);
  return { style: outlineStyle, width: parseFloat(outlineWidth), contrast: (a! + 0.05) / (b! + 0.05) };
});

for (const media of [{ colorScheme: "light" }, { colorScheme: "dark" }, { forcedColors: "active" }] as const) {
  for (const name of ["menu", "menu with choices", "search"]) {
    test(`one sees which row of a ${name} one is on, ${Object.values(media)[0]}`, async ({ page }) => {
      await page.emulateMedia(media);
      const what = await OPEN[name]!(page);
      await expect(what).toHaveCSS("opacity", "1");
      for (const key of ["ArrowDown", "ArrowDown", "ArrowUp"]) {
        await page.keyboard.press(key);
        const { style, width, contrast } = await frame(page);
        // In the search the focus stays in the field, which has to name the same row.
        if (name === "search") {
          await expect(page.getByRole("combobox", { name: "Search" })).toHaveAttribute("aria-activedescendant", (await what.locator("[data-highlighted]").getAttribute("id"))!);
        }
        expect({ style, width }).toEqual({ style: "solid", width: 2 });
        expect(contrast).toBeGreaterThanOrEqual(3);
      }
      const others = await what.locator("[role^=menuitem], [role=option]").evaluateAll((rows) =>
        rows.filter((row) => !row.hasAttribute("data-highlighted")).map((row) => getComputedStyle(row).outlineStyle));
      expect(new Set(others)).toEqual(new Set(["none"]));
      if (!("forcedColors" in media)) await audit(page);
    });
  }
}

test("a menu works by keyboard and gives the focus back", async ({ page }) => {
  const trigger = page.getByRole("button", { name: "Task", exact: true });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Open beside this" })).toBeFocused();
  await page.keyboard.press("m");
  await expect(page.getByRole("menuitem", { name: "Move to" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menuitem", { name: "Orchard", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("menuitem", { name: "Move to" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Open beside this" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status").getByText("Snoozed", { exact: true })).toBeVisible();
  await expect(trigger).toBeFocused();
});

test("a menu with several choices stays open and says what is chosen", async ({ page }) => {
  await page.getByRole("button", { name: "Show" }).click();
  const done = page.getByRole("menuitemcheckbox", { name: "Done" });
  await expect(done).toHaveAttribute("aria-checked", "false");
  await done.click();
  await expect(done).toHaveAttribute("aria-checked", "true");
});

test("light or dark follows the system until one is chosen", async ({ page }) => {
  const [light, dark] = ["rgb(255, 255, 255)", "rgb(20, 32, 27)"];
  const body = page.locator("body");
  await expect(body).toHaveCSS("background-color", light);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(body).toHaveCSS("background-color", dark);
  await page.getByRole("button", { name: "Show" }).click();
  await page.getByRole("menuitemradio", { name: "Light", exact: true }).click();
  await expect(body).toHaveCSS("background-color", light);
});

test("one sees which tab is open, also with forced colors", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  const lines = () => page.getByRole("tablist").first().getByRole("tab").evaluateAll((all) =>
    all.map((el) => ({ open: el.getAttribute("aria-selected") === "true", line: getComputedStyle(el).borderBottomColor })));
  // The colors fade for a moment.
  await expect(async () => {
    const [open, ...others] = (await lines()).sort((a, b) => Number(b.open) - Number(a.open));
    for (const one of others) expect(one.line).not.toBe(open!.line);
  }).toPass({ timeout: 2000 });
});

test("one sees which of a few choices holds, also with forced colors", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  const group = page.getByRole("radiogroup", { name: "Show" });
  const looks = () => group.locator("label").evaluateAll((all) => all.map((one) => {
    const { color, backgroundColor, borderTopColor, forcedColorAdjust } = getComputedStyle(one);
    return { chosen: one.querySelector("input")!.checked, color, backgroundColor, borderTopColor, forcedColorAdjust };
  }));
  // The colors the system itself uses for what is chosen.
  const [back, text] = await page.evaluate(() => ["SelectedItem", "SelectedItemText"].map((name) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.color = name;
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  }));
  for (const name of ["Under way", "Done"]) {
    await group.getByRole("radio", { name }).check();
    await expect.poll(async () => (await looks()).filter((one) => one.backgroundColor === back).length).toBe(1);
    for (const { chosen, ...look } of await looks()) {
      if (chosen) expect(look).toEqual({ color: text, backgroundColor: back, borderTopColor: back, forcedColorAdjust: "none" });
      else expect(look.backgroundColor).not.toBe(back);
    }
  }
});

/** The middle of a radio button or a checkbox, as one sees it. */
async function middle(page: Page, one: Locator) {
  await one.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await one.boundingBox())!;
  return page.screenshot({ clip: { x: Math.round(x + width / 2) - 2, y: Math.round(y + height / 2) - 2, width: 4, height: 4 } });
}
const chosen = async (page: Page, one: Locator) => {
  const before = await middle(page, one);
  await one.check();
  return !(await middle(page, one)).equals(before);
};

test("one sees what is chosen and confirmed in a list, also with forced colors", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  expect(await chosen(page, page.getByRole("radio", { name: /Claude Code/ }))).toBe(true);
  expect(await chosen(page, page.getByRole("checkbox", { name: "I looked at what the last worker did" }))).toBe(true);
});

orchardTest("one sees what is chosen on the present screens too, also with forced colors", async ({ page, orchard }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await orchard.open("tasks/t-aside");
  expect(await chosen(page, page.getByRole("radio", { name: /For 30 days/ }))).toBe(true);
});

test("the search keeps the focus in its field and picks with Enter", async ({ page }) => {
  await page.getByRole("button", { name: "Search ⌘K" }).focus();
  await page.keyboard.press("Control+k");
  const field = page.getByRole("combobox", { name: "Search" });
  await expect(field).toBeFocused();
  await expect(page.getByRole("option")).toHaveCount(5);
  await page.keyboard.type("lo");
  await expect(page.getByRole("option")).toHaveText([/Keep long logs readable/]);
  await page.keyboard.type("zz");
  await expect(page.getByText("Nothing fits.")).toBeVisible();
  await field.fill("council");
  await expect(field).toHaveAttribute("aria-activedescendant", /./);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Say when a council is worth it")).toBeVisible();
  await expect(page.getByRole("button", { name: "Search ⌘K" })).toBeFocused();
});

test("the search has a button that closes it, and names its results", async ({ page }) => {
  const opener = page.getByRole("button", { name: "Search ⌘K" });
  const dialog = page.getByRole("dialog", { name: "Search" });
  for (const close of [
    (button: Locator) => button.click(),
    async (button: Locator) => {
      await page.keyboard.press("Tab");
      await expect(button).toBeFocused();
      await page.keyboard.press("Enter");
    },
  ]) {
    await opener.click();
    await expect(page.getByRole("combobox", { name: "Search" })).toBeFocused();
    await expect(dialog.getByRole("listbox", { name: "Results" }).getByRole("option")).toHaveCount(5);
    await close(dialog.getByRole("button", { name: "Close search" }));
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  }
});

test("a dialog holds the focus and gives it back", async ({ page }) => {
  await page.getByRole("button", { name: "Send it back" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAccessibleDescription(/starts from the same commit/);
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((el) => el.contains(document.activeElement)), `after ${i + 1} tabs`).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send it back" })).toBeFocused();
});

test("tabs, folds and tooltips work by keyboard", async ({ page }) => {
  await page.getByRole("tab", { name: "Design" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tabpanel", { name: "Changes" })).toHaveText("What the worker changed.");

  const done = page.getByRole("button", { name: /^Done/ });
  await expect(done).toHaveAttribute("aria-expanded", "false");
  await done.focus();
  await page.keyboard.press("Space");
  await expect(done).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("Twelve finished tasks.")).toBeVisible();

  await page.getByRole("button", { name: "Below" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: "Find a task" })).toBeFocused();
  // The one before may still be fading out.
  await expect(page.locator("[data-slot=tooltip-content][data-open]")).toHaveText("Find a task");
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-slot=tooltip-content]")).toHaveCount(0);
});

test("a button that is off but can be reached does nothing", async ({ page }) => {
  const off = page.getByRole("button", { name: "Off, but it can be reached" });
  await off.focus();
  await expect(off).toBeFocused();
  await expect(off).toHaveAttribute("aria-disabled", "true");
});

test("nothing moves for whoever asked for less motion", async ({ page }) => {
  await page.getByRole("button", { name: "Send it back" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveCSS("transition-duration", "0.15s");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(dialog).toHaveCSS("transition-duration", "0s");
});

orchardTest("the classes of a component win over the present screens' own look", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/settings");
  await page.getByRole("button", { name: /^(Change the|Choose a) Lead$/ }).click();
  const cancel = page.getByRole("main").getByRole("button", { name: "Cancel" });
  await expect(cancel).toHaveCSS("color", "rgb(23, 42, 37)");
  await cancel.evaluate((el) => el.classList.add("text-destructive"));
  await expect(cancel).toHaveCSS("color", "rgb(164, 49, 42)");
});

test("the page itself does not contain this one", () => {
  const dist = new URL("../../dist/", import.meta.url);
  const files = readdirSync(dist, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  expect(files.filter((file) => file.name.endsWith(".html")).map((file) => file.name)).toEqual(["index.html"]);
  for (const file of files) expect(readFileSync(`${file.parentPath}/${file.name}`, "utf8"), file.name).not.toContain("What does this do?");
});
