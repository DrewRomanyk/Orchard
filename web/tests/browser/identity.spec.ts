// Guards tap, data: a change that came meanwhile stops the tap and loses nothing
import type { Locator, Page } from "@playwright/test";
import { audit, expect, pick, pickProject, projectChoice, sidebar, test, type Orchard } from "./orchard.ts";

// A project has an icon, a color and a key, and every place that names it shows them the same way.

const area = (page: Page) => page.getByRole("region", { name: "Icon, color and key" });
const saving = (page: Page) => area(page).getByRole("button", { name: "Change key", exact: true });
const opening = (page: Page) => area(page).getByRole("button", { name: "Change the icon, color and key" });
async function settings(orchard: Orchard, page: Page): Promise<void> {
  await orchard.open("projects/prj-orchard/settings");
  await opening(page).click();
}
/** The project where its name stands. */
const named = (where: Page | Locator, name = "Orchard") => where.locator("[data-project-name]", { hasText: name });
const title = (page: Page) => page.getByRole("heading", { level: 1 });

test("the owner chooses an icon, a color and a key, and every page shows them", async ({ page, orchard }) => {
  await settings(orchard, page);
  await expect(saving(page)).toHaveCount(0);
  await expect(area(page).getByRole("radio", { name: "Leaf" })).toBeChecked();
  await area(page).getByRole("radio", { name: "Rocket" }).check();
  await area(page).getByRole("radio", { name: "Pink" }).check();
  await area(page).getByRole("textbox", { name: "Key" }).fill("rg w");
  await expect(area(page).getByRole("textbox", { name: "Key" })).toHaveValue("RGW");
  // Both looks are there before the key changes.
  await expect.poll(() => orchard.mock.project("prj-orchard").identity).toEqual({ icon: "rocket", color: "#be185d", key: "ORC" });
  await expect(area(page).locator("[data-slot=identity-sample]")).toHaveText([/^Orchard.*RGW-14$/, /^Orchard.*RGW-14$/]);
  await expect(area(page).locator("[data-slot=identity-sample] [data-mark=rocket]")).toHaveCount(2);
  await audit(page);
  await saving(page).click();
  await expect(area(page)).toContainText("Tasks are called RGW-1, RGW-2 and so on");
  expect(orchard.sent()).toHaveLength(3);
  expect(orchard.sent().slice(-1)).toMatchObject([{ path: "/api/projects/prj-orchard/identity", body: {
    identity: { icon: "rocket", color: "#be185d", key: "RGW" }, was: { icon: "rocket", color: "#be185d", key: "ORC" },
  } }]);
  for (const address of ["", "work", "projects/prj-orchard", "settings", "tasks/t-late"]) {
    await page.goto(`${orchard.url}#/${address}`);
    await expect(named(page).first()).toBeAttached();
    const marks = await named(page).locator("svg[data-mark]").evaluateAll((all) => all.map((one) => one.getAttribute("data-mark")));
    expect(new Set(marks), address).toEqual(new Set(["rocket"]));
  }
  await expect(title(page).locator("xpath=..")).toContainText("RGW-");
});

test("any one emoji takes the place of the icon, and a word does not", async ({ page, orchard }) => {
  await settings(orchard, page);
  const emoji = area(page).getByLabel("Or any emoji");
  for (const no of ["ab", "🚀🚀", "🚀 up"]) {
    await emoji.fill(no);
    await expect(area(page)).toContainText("Enter exactly one emoji, or none.");
    expect(orchard.sent()).toEqual([]);
    await expect(area(page).locator("[data-slot=identity-sample] [data-mark=leaf]")).toHaveCount(2);
  }
  await emoji.fill("👩‍🚀");
  await expect.poll(() => orchard.mock.project("prj-orchard").identity.emoji).toBe("👩‍🚀");
  await expect(named((await sidebar(page))).first().locator("svg[data-mark]")).toHaveAttribute("data-mark", "👩‍🚀");
  await expect((await sidebar(page)).getByRole("list", { name: "Projects" }).getByRole("link", { name: "Orchard", exact: true })).toBeVisible();
});

test("a key of another project is refused with the reason, and nothing that was chosen is lost", async ({ page, orchard }) => {
  orchard.mock.project("prj-pack").earlierKeys = ["PACK"];
  await settings(orchard, page);
  const key = area(page).getByRole("textbox", { name: "Key" });
  await key.fill("R");
  await expect(saving(page)).toHaveAccessibleDescription("A key has 2 to 4 characters and begins with a letter.");
  await key.fill("ep");
  await saving(page).click();
  await expect(area(page).getByRole("alert")).toContainText("“Engineering pack” has the key EP. Choose another one.");
  await key.fill("pack");
  await saving(page).click();
  await expect(area(page).getByRole("alert")).toContainText("“Engineering pack” had the key PACK before, and its old links still use it.");
  await expect(key).toHaveValue("PACK");
  await audit(page);
  // What was typed is still there after another page.
  await page.goto(`${orchard.url}#/settings`);
  await page.goBack();
  await expect(key).toHaveValue("PACK");
  expect(orchard.mock.project("prj-orchard").identity.key).toBe("ORC");
});

test("a change that came meanwhile stops the tap", async ({ page, orchard }) => {
  await settings(orchard, page);
  await area(page).getByLabel("Key", { exact: true }).fill("NEW");
  orchard.mock.project("prj-orchard").identity.key = "OTH";
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(area(page)).toContainText("the key of this project");
  expect(orchard.sent()).toEqual([]);
  expect(orchard.mock.project("prj-orchard").identity.icon).toBe("leaf");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`a color of one's own can be seen everywhere, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme });
    for (const color of ["#ffffff", "#000000", "#ffff00"]) {
      orchard.mock.project("prj-orchard").identity.color = color;
      await orchard.open("projects/prj-orchard/settings");
      const drawn = await named(page.getByRole("main")).first().locator("svg[data-mark]").evaluate((svg) => {
        const [tile, sign] = [svg.querySelector("rect")!, svg.querySelector("svg")!].map((el, i) => getComputedStyle(el)[i ? "stroke" : "fill"]);
        const light = (text: string) => {
          const [r, g, b] = text.match(/[\d.]+/g)!.slice(0, 3).map((one) => Number(one) / 255).map((one) => (one <= .04045 ? one / 12.92 : ((one + .055) / 1.055) ** 2.4));
          return .2126 * r! + .7152 * g! + .0722 * b!;
        };
        const [a, b] = [light(tile!), light(sign!)];
        return { ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), dark: a < .3 };
      });
      expect(drawn.ratio, color).toBeGreaterThan(4.4);
      expect(drawn.dark, `${color}, the tile`).toBe(colorScheme === "dark");
    }
    await opening(page).click();
    await area(page).locator("input[type=color]").fill("#ffee00");
    await expect(area(page)).toContainText("Your own color, #ffee00");
    await audit(page);
  });
}

test("a task is found by its short name and opened by an address with it, also with a key from before", async ({ page, orchard }) => {
  const { mock } = orchard;
  const project = mock.project("prj-orchard");
  project.earlierKeys = ["OLD"];
  await orchard.open("tasks/t-late");
  const name = (await page.getByRole("main").locator("[data-task-name]").first().textContent())!;
  expect(name).toMatch(/^ORC-\d+$/);
  const number = name.split("-")[1]!;
  const heading = await title(page).textContent();

  for (const typed of [name.toLowerCase(), `OLD-${number}`]) {
    await page.goto(`${orchard.url}#/settings`);
    await expect(title(page)).toHaveText("Settings");
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("combobox", { name: "Search" }).fill(typed);
    await expect(page.getByRole("option").first()).toContainText(name);
    await page.keyboard.press("Enter");
    await expect(title(page)).toHaveText(heading!);
  }
  for (const address of [name, name.toLowerCase(), `OLD-${number}`]) {
    await page.goto(`${orchard.url}#/settings`);
    await expect(title(page)).toHaveText("Settings");
    await page.goto(`${orchard.url}#/tasks/${address}`);
    await expect(title(page), address).toHaveText(heading!);
  }
  await page.goto(`${orchard.url}#/tasks/ORC-9999`);
  await expect(page.getByRole("main")).toContainText("This task does not exist");
  await expect(title(page)).not.toHaveText(heading!);
});

test("the field for a new task names its project with its icon, and the keyboard picks another", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new");
  await expect(projectChoice(page).locator("[data-mark=box]")).toBeVisible();
  await projectChoice(page).click();
  await expect(page.getByRole("menuitemradio")).toHaveCount(2);
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["New project…"]);
  await page.keyboard.press("Escape");
  await expect(projectChoice(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio")).toHaveCount(2);
  await audit(page);
  await page.keyboard.press("Escape");
  await expect(projectChoice(page)).toBeFocused();
  await pickProject(page, "Orchard");
  await expect(projectChoice(page).locator("[data-mark=leaf]")).toBeVisible();
});

test("the search shows a project and its pages with its icon", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard");
  for (const [words, row] of [["orchard", "Orchard"], ["settings orchard", "Settings of Orchard"], ["who accepts", "Who accepts results in Orchard"], ["lead orchard", "The Lead of Orchard"]] as const) {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("combobox", { name: "Search" }).fill(words);
    await expect(page.getByRole("option", { name: row, exact: true }).locator("[data-mark=leaf]")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Search" })).toHaveCount(0);
  }
});

test("an archived project looks as it did, also where it is deleted", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack");
  await pick(page, "Archive");
  await expect(page.getByRole("region", { name: "Just archived" }).locator("[data-mark=box]")).toBeVisible();
  await page.goto(`${orchard.url}#/projects/prj-pack`);
  await expect(title(page).locator("[data-mark=box]")).toBeVisible();
  await page.goto(`${orchard.url}#/projects`);
  const row = page.getByRole("region", { name: "Archived" }).getByRole("listitem");
  await expect(row.locator("[data-mark=box]")).toBeVisible();
  await row.getByRole("button", { name: "Delete…" }).click();
  await expect(page.getByRole("dialog", { name: "Delete Engineering pack?" }).locator("[data-mark=box]")).toBeVisible();
  await audit(page);
});

test("the path above a task leaves its project a name, also on a narrow phone", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  const name = page.getByRole("navigation", { name: "Where you are" }).locator("[data-project-name] > :last-child");
  await expect(name).toHaveText("Orchard");
  expect((await name.boundingBox())!.width).toBeGreaterThan(30);
});

test("every list on Home and of the work calls a task by its name", async ({ page, orchard }) => {
  await orchard.open("home");
  await expect(page.getByRole("table", { name: "Working" }).getByRole("row").filter({ hasText: /^ORC-\d+ / })).toHaveCount(2);
  await page.goto(`${orchard.url}#/work`);
  await page.getByRole("radio", { name: "Dependencies" }).check();
  await expect(page.locator("#main [role=listitem]", { hasText: "Refuse late saves" }).locator("[data-task-name]").first()).toHaveText("ORC-2");
});
