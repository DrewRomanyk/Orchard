// Guards nothing
import type { Locator, Page } from "@playwright/test";
import { audit, expect, sidebar, tapRow, test, type Orchard } from "./orchard.ts";

const strip = (page: Page) => page.getByRole("tablist", { name: "Open beside the page" });
const tabs = (page: Page) => strip(page).getByRole("tab");
const seen = (page: Page) => strip(page).getByRole("tab", { selected: true });
const menu = (page: Page) => page.getByRole("menu");
const item = (page: Page, name: string) => menu(page).getByRole("menuitem", { name, exact: true });
const phone = () => test.info().project.name === "phone";
const BUILD = "talk.t-pays.t-pays-build", BRIEF = "design.t-pays", LEAD = "lead.prj-orchard";
const at = (panel: string) => `#/tasks/t-pays?panel=${panel}`;

async function openMenu(page: Page, target: Locator) {
  if (phone()) {
    const row = target.locator("..");
    await row.getByRole("button", { name: /^More about / }).and(row.locator(":scope > button")).tap();
  } else await target.click({ button: "right" });
  await expect(menu(page)).toBeVisible();
}

async function openTabs(page: Page, orchard: Orchard) {
  await orchard.open("tasks/t-pays");
  for (const panel of [BUILD, BRIEF, LEAD]) {
    await page.goto(orchard.url + at(panel));
    await expect(seen(page)).toHaveCount(1);
  }
  await expect(tabs(page)).toHaveText(["Build", "Brief", "Lead"]);
}

test("the phase names its thread once and keeps the heading and distinct steps", async ({ page, orchard }) => {
  const [step, task] = orchard.mock.phase("t-pays-build");
  step.name = "Implement";
  await orchard.open(at(BUILD).slice(2));
  await expect(seen(page)).toHaveText("Build");
  const heading = page.getByRole("tabpanel").getByRole("heading", { name: "Thread of Implement" });
  await expect(heading).toHaveCount(1);
  await expect.poll(async () => (await heading.boundingBox())!.height).toBeLessThanOrEqual(1);
  if (phone()) await expect(heading).toBeFocused();
  const start = await page.getByRole("tabpanel").evaluate((panel) => panel.getBoundingClientRect().top);
  expect(start).toBeGreaterThan(0);
  expect(await heading.evaluate((el) => el.parentElement!.getBoundingClientRect().bottom)).toBeCloseTo(start, 0);
  await audit(page);
  for (const phase of task.phaseDetails) Object.assign(phase, { partOf: "Build", sharesAgent: true, review: false });
  orchard.mock.changed([task.id], [task.projectId]);
  const steps = page.getByRole("navigation", { name: "Steps with a thread" });
  await expect(steps.getByRole("link", { name: "Implement" })).toHaveAttribute("aria-current", "true");
  await steps.getByRole("link", { name: "Review" }).click();
  await expect(steps.getByRole("link", { name: "Review" })).toHaveAttribute("aria-current", "true");
  await expect(tabs(page)).toHaveText(["Build"]);
  await page.goto(orchard.url + at("changes.t-pays.t-pays-build"));
  await expect(page.getByRole("heading", { name: "Changes of Implement" })).toBeInViewport();
});

test("a background tab has its own link, menu and neighbour", async ({ page, orchard }) => {
  await openTabs(page, orchard);
  const field = page.getByRole("textbox", { name: "Write to the Lead" }).filter({ visible: true });
  await field.fill("Keep these words");
  const build = tabs(page).first();
  await openMenu(page, build);
  await expect(menu(page).getByRole("menuitem")).toHaveText(["Open in new tab", "Copy link", "Close", "Close others"]);
  await expect(item(page, "Open in new tab")).toHaveAttribute("href", at(BUILD));
  await expect(item(page, "Open in new tab")).toHaveAttribute("target", "_blank");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await tapRow(item(page, "Copy link"));
  await expect(menu(page)).toHaveCount(0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(orchard.url + at(BUILD));
  await expect(seen(page)).toHaveText("Lead");
  await build.press("Shift+F10");
  await tapRow(item(page, "Close"));
  await expect(tabs(page)).toHaveText(["Brief", "Lead"]);
  await expect(tabs(page).first()).toBeFocused();
  await expect(field).toHaveValue("Keep these words");
  await openMenu(page, seen(page));
  await tapRow(item(page, "Close"));
  await expect(seen(page)).toHaveText("Brief");
  await expect(seen(page)).toBeFocused();
  await openMenu(page, seen(page));
  await expect(item(page, "Close others")).toBeDisabled();
  await tapRow(item(page, "Close"));
  await expect(strip(page)).toHaveCount(0);
  await expect(page.locator("body")).not.toBeFocused();
  await page.goto(orchard.url + at(LEAD));
  await expect(tabs(page)).toHaveText(["Lead"]);
  await expect(field).toHaveValue("Keep these words");
  expect(orchard.sent()).toEqual([]);
});

test("close others keeps the chosen tab and Back passes the closed tabs", async ({ page, orchard }) => {
  await openTabs(page, orchard);
  await openMenu(page, tabs(page).first());
  await tapRow(item(page, "Close others"));
  await expect(tabs(page)).toHaveText(["Build"]);
  await expect(seen(page)).toBeFocused();
  await expect(page).toHaveURL(orchard.url + at(BUILD));
  await page.goBack();
  await expect(strip(page)).toHaveCount(0);
  await page.goto(orchard.url + at(LEAD));
  await expect(tabs(page)).toHaveText(["Build", "Lead"]);
  await openMenu(page, seen(page));
  await tapRow(item(page, "Close others"));
  await expect(tabs(page)).toHaveText(["Lead"]);
  await expect(seen(page)).toBeFocused();
  expect(orchard.sent()).toEqual([]);
});

test("closing a tab in another window retires its menu", async ({ page, orchard }) => {
  await openTabs(page, orchard);
  await openMenu(page, tabs(page).first());
  await page.evaluate(() => {
    const key = "orchard.settings", settings = JSON.parse(localStorage.getItem(key)!);
    settings.tabs["tasks/t-pays"].shift();
    localStorage.setItem(key, JSON.stringify(settings));
    dispatchEvent(new StorageEvent("storage", { key }));
  });
  await expect(tabs(page)).toHaveText(["Brief", "Lead"]);
  await expect(menu(page)).toHaveCount(0);
  await expect(seen(page)).toHaveText("Lead");
});

test("an initiative in the sidebar offers its own page and link", async ({ page, orchard }) => {
  await orchard.open();
  const row = (await sidebar(page)).locator("[data-initiative=i-handoff]");
  await openMenu(page, row);
  await expect(menu(page).getByRole("menuitem")).toHaveText(["Open", "Copy link"]);
  await expect(item(page, "Open")).toHaveAttribute("href", "#/initiatives/i-handoff");
  await tapRow(item(page, "Open"));
  await expect(page).toHaveURL(/#\/initiatives\/i-handoff$/);
  expect(orchard.sent()).toEqual([]);
});

test("named rows on Home, lists, boards and dependencies use the same menu", async ({ page, orchard }) => {
  orchard.mock.initiatives[0]!.state = "asks";
  await orchard.open();
  const main = page.getByRole("main");
  const check = async (about: string, path: string) => {
    const row = main.locator(`[data-menu="${about}"]`).first();
    await openMenu(page, row);
    await expect(item(page, "Open")).toHaveAttribute("href", "#/" + path);
    await page.keyboard.press("Escape");
    await expect(menu(page)).toHaveCount(0);
  };
  await check("initiative.i-handoff", "initiatives/i-handoff");
  await check("task.t-late", "tasks/t-late");
  await page.goto(orchard.url + "#/work");
  for (const name of ["List", "Board", "Dependencies"]) {
    await page.getByRole("radio", { name, exact: true }).check();
    await check("task.t-late", "tasks/t-late");
    await check("initiative.i-handoff", "initiatives/i-handoff");
    await audit(page);
  }
  await page.goto(orchard.url + "#/settings/projects");
  await check("project.prj-orchard", "projects/prj-orchard");
  expect(orchard.sent()).toEqual([]);
});

test("a linked artifact keeps the task it was opened from", async ({ page, orchard }) => {
  orchard.mock.artifacts.fill();
  await orchard.open("tasks/t-pays");
  const task = page.getByRole("main");
  const about = "artifact.t-pays.art-flag";
  if (phone()) await task.locator(`[data-more="${about}"]`).tap();
  else await task.locator(`[data-menu="${about}"]`).click({ button: "right" });
  await expect(item(page, "Open in the panel")).toHaveAttribute("href", at(about));
  await tapRow(item(page, "Open in the panel"));
  await expect(seen(page)).toHaveText("Flag");
  expect(orchard.sent()).toEqual([]);
});

test("two threads called Build keep their own targets in the project", async ({ page, orchard }) => {
  const project = "projects/prj-orchard";
  const other = "talk.t-logs.t-logs-build";
  await orchard.open(project + "?panel=" + BUILD);
  await page.goto(orchard.url + "#/" + project + "?panel=" + other);
  await expect(tabs(page)).toHaveText(["Build Show who pays before every start", "Build Keep long logs readable"]);
  if (phone()) {
    await expect(strip(page).getByRole("button", { name: "More about Build tab, Show who pays before every start" })).toHaveCount(1);
    await expect(strip(page).getByRole("button", { name: "More about Build tab, Keep long logs readable" })).toHaveCount(1);
  }
  await openMenu(page, tabs(page).first());
  await expect(item(page, "Open in new tab")).toHaveAttribute("href", "#/" + project + "?panel=" + BUILD);
  await tapRow(item(page, "Close others"));
  await expect(seen(page)).toHaveAccessibleName(/^Thread of Build: Show who pays/);
  await expect(page.getByRole("heading", { name: "Thread of Build" })).toBeInViewport();
  await audit(page);
});

test("selected words keep the browser menu by key too", async ({ page, orchard }) => {
  await orchard.open();
  const row = (await sidebar(page)).locator("[data-initiative=i-handoff]");
  await row.focus();
  const taken = await row.evaluate((link) => {
    getSelection()!.selectAllChildren(link);
    return !link.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }));
  });
  expect(taken).toBe(false);
  await expect(menu(page)).toHaveCount(0);
});

test("the source thread and named task details have their own menus", async ({ page, orchard }) => {
  const task = orchard.mock.task("t-late");
  task.cameFrom = { threadId: "h2", begins: orchard.mock.threads.shown("h2").begins };
  await orchard.open("tasks/t-late");
  const way = page.getByRole("list", { name: "The way of this task" });
  const source = way.getByRole("link").and(way.locator('[href$="panel=thread.h2"]'));
  await openMenu(page, source);
  await expect(item(page, "Open in the panel")).toHaveAttribute("href", "#/tasks/t-late?panel=thread.h2");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await page.goto(orchard.url + "#/tasks/t-late?panel=task.t-late");
  const facts = page.getByRole("tabpanel");
  for (const path of ["threads/h2", "initiatives/i-handoff", "projects/prj-orchard"]) {
    await openMenu(page, facts.locator(`a[href="#/${path}"]`));
    await expect(item(page, "Open")).toHaveAttribute("href", "#/" + path);
    await page.keyboard.press("Escape");
    await expect(menu(page)).toHaveCount(0);
  }
  await audit(page);
  expect(orchard.sent()).toEqual([]);
});
