import type { Page } from "@playwright/test";
import { connected, drafted } from "../../mock/story.ts";
import { expect, sidebar, test, type Orchard } from "./orchard.ts";

// What comes by itself never takes the keyboard out of what the owner is in. Each test types on after it came.

const phone = () => test.info().project.name === "phone";
const title = (page: Page) => page.locator("#main h1");
const field = (page: Page) => page.getByRole("combobox", { name: "Search" });
const LATE = "Refuse late saves from a stopped worker";

/** Holds the answers to a read back until the returned function is called. */
async function hold(page: Page, path: string): Promise<() => void> {
  let go = () => {};
  const free = new Promise<void>((done) => (go = done));
  await page.route(path, async (route) => { await free; await route.continue(); });
  return go;
}

/** Opens a task that is still on its way, once the frame around it is there. */
async function onItsWay(page: Page, orchard: Orchard): Promise<() => void> {
  const arrives = await hold(page, "**/api/tasks/t-late");
  await orchard.open("tasks/t-late");
  await expect(page.getByRole("link", { name: "New task" })).toBeVisible();
  await expect(page.getByText("Loading the task…")).toBeVisible();
  return arrives;
}

async function search(page: Page, words: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(words);
}

async function closeSearch(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** Another tab signs in anew, and nobody tells this one. So its next stream belongs to another session, as after a restart. */
async function signInElsewhere(page: Page, orchard: Orchard): Promise<void> {
  const other = await page.context().newPage();
  await other.addInitScript(() => { BroadcastChannel.prototype.postMessage = () => {}; });
  await other.goto(`${orchard.url}#/settings`);
  await other.getByRole("button", { name: "Sign out" }).click();
  await other.getByLabel("One-time code").fill(orchard.mock.code);
  await other.keyboard.press("Enter");
  await expect(other.locator("#main")).toBeVisible();
  await other.close();
  await page.bringToFront();
}

test("a page that arrives leaves the search its focus, and gets it once the search closes", async ({ page, orchard }) => {
  const arrives = await onItsWay(page, orchard);
  await search(page, "late");
  arrives();
  await expect(title(page)).toHaveText(LATE);
  await page.keyboard.type(" saves");
  await expect(field(page)).toHaveValue("late saves");
  await closeSearch(page);
  await expect(title(page)).toBeFocused();
});

test("a page that arrives after the search has closed takes the focus", async ({ page, orchard }) => {
  const arrives = await onItsWay(page, orchard);
  await search(page, "late");
  await closeSearch(page);
  // Nothing on the page had the focus, so nothing outside of it gets it.
  await expect(page.locator("body")).toBeFocused();
  arrives();
  await expect(title(page)).toHaveText(LATE);
  await expect(title(page)).toBeFocused();
});

test("the focus goes back to where it was before the search, also if a page arrived meanwhile", async ({ page, orchard }) => {
  const arrives = await onItsWay(page, orchard);
  const button = page.locator("[data-frame]").getByRole("button", { name: "Search", exact: true });
  await button.click();
  await page.keyboard.type("late");
  arrives();
  await expect(title(page)).toHaveText(LATE);
  await page.keyboard.type(" saves");
  await expect(field(page)).toHaveValue("late saves");
  await closeSearch(page);
  await expect(button).toBeFocused();
});

test("a page that arrives leaves the open sidebar its focus", async ({ page, orchard }) => {
  test.skip(!phone(), "Only a small screen has it in a drawer.");
  const arrives = await onItsWay(page, orchard);
  const nav = await sidebar(page);
  const link = nav.getByRole("link", { name: "All work" });
  await link.focus();
  arrives();
  await expect(title(page)).toHaveText(LATE);
  await page.waitForTimeout(100);
  await expect(link).toBeFocused();
  // The search that is opened from there closes on the page that came meanwhile.
  await page.getByRole("dialog").evaluate((drawer: HTMLElement) => { drawer.style.transitionDuration = "800ms"; });
  await nav.getByRole("button", { name: "Search", exact: true }).click();
  await expect(field(page)).toBeFocused();
  // The sidebar goes away while the search still closes, and leaves it to the search where the focus goes.
  await page.getByRole("dialog", { name: "Search" }).evaluate(async (popup: HTMLElement) => {
    // One that is still opening would close faster than this says.
    await Promise.all(popup.getAnimations().map((one) => one.finished));
    popup.style.transitionDuration = "1600ms";
  });
  await closeSearch(page);
  await expect(title(page)).toBeFocused();
});

test("the browser's Back closes a tab behind the open sidebar, which keeps its focus", async ({ page, orchard }) => {
  test.skip(!phone(), "Only a small screen has it in a drawer.");
  await orchard.open("tasks/t-late");
  await page.getByRole("button", { name: "See changed files" }).click();
  await expect(page.getByRole("heading", { name: "Build: changes" })).toBeFocused();
  const link = (await sidebar(page)).getByRole("link", { name: "All work" });
  await link.focus();
  await page.goBack();
  await expect(page.locator("[role=tab][aria-selected=true]")).toHaveText("Overview");
  await page.waitForTimeout(100);
  await expect(link).toBeFocused();
});

test("an answer leaves an open menu its focus", async ({ page, orchard }) => {
  orchard.mock.leftForLead("prj-pack", "Is the review skill still too long?");
  await orchard.open("needs-you");
  const row = page.getByRole("row").filter({ hasText: "Your message to the Lead" });
  await expect(row).toBeVisible();
  const answers = await hold(page, "**/lead/messages");
  await row.getByRole("button", { name: "Start the Lead" }).click();
  const button = page.getByRole("button", { name: /^Kind:/ });
  await button.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  answers();
  await expect(row).toHaveCount(0);
  await page.waitForTimeout(150);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("an answer and a refusal leave the search its focus", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/settings");
  const save = page.getByRole("button", { name: "Save the settings" });
  await page.getByLabel("Name", { exact: true }).fill("Orchard two");
  const answers = await hold(page, "**/api/projects/prj-orchard/settings");
  await save.click();
  await search(page, "late");
  answers();
  await expect(page.getByText("Settings saved", { exact: true })).toBeAttached();
  await page.waitForTimeout(150);
  await page.keyboard.type(" saves");
  await expect(field(page)).toHaveValue("late saves");
  await closeSearch(page);
  await expect(save).toBeFocused();

  await orchard.open("tasks/t-council");
  await page.getByRole("radio", { name: /Yes, always/ }).check();
  orchard.mock.slow = 400;
  const record = page.getByRole("button", { name: "Record for r1" });
  await record.click();
  await search(page, "late");
  // It is not only about fields.
  const close = page.getByRole("button", { name: "Close search" });
  await close.focus();
  await expect(page.locator("[role=alert]")).toContainText("Your answer was not recorded.");
  await page.waitForTimeout(100);
  await expect(close).toBeFocused();
  await closeSearch(page);
  await expect(record).toBeFocused();
});

test("an answer and a refusal leave the field its focus in which the owner writes by now", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/settings");
  const line = page.getByLabel("A line beside the link, if you want one");
  await page.getByLabel("Name", { exact: true }).fill("Orchard two");
  const answers = await hold(page, "**/api/projects/prj-orchard/settings");
  await page.getByRole("button", { name: "Save the settings" }).click();
  await line.fill("");
  await page.keyboard.type("Open the");
  answers();
  await expect(page.getByText("Settings saved", { exact: true })).toBeAttached();
  await page.waitForTimeout(150);
  await page.keyboard.type(" list");
  await expect(line).toHaveValue("Open the list");

  await orchard.open("tasks/t-council");
  await page.getByText("Add an artifact").click();
  const link = page.getByLabel("Paste a link or a path");
  await page.getByRole("radio", { name: /Yes, always/ }).check();
  orchard.mock.slow = 400;
  await page.getByRole("button", { name: "Record for r1" }).click();
  await link.focus();
  await page.keyboard.type("https://");
  await expect(page.getByRole("alert")).toContainText("Your answer was not recorded.");
  await page.keyboard.type("example.com");
  await expect(link).toHaveValue("https://example.com");
});

test("a question that another window answered leaves the field its focus in which the owner writes", async ({ page, orchard }) => {
  await orchard.open("tasks/t-aside?question=req-keep");
  await expect(page.getByRole("heading", { name: "How long should set-aside edits be kept?" })).toBeFocused();
  await page.getByText("Add an artifact").click();
  const link = page.getByLabel("Paste a link or a path");
  await link.focus();
  await page.keyboard.type("https://");
  orchard.mock.leadAnswers("req-keep", "keep-2b", "Design r2, Scope 1.");
  await expect(page.getByText("Design r2, Scope 1.")).toBeVisible();
  await page.keyboard.type("example.com");
  await expect(link).toHaveValue("https://example.com");
});

test("a draft that is gone says so behind the search", async ({ page, orchard }) => {
  const { mock } = orchard;
  const tool = { ...connected("e1", "Claude Code"), mayDraft: true, choice: 1 };
  mock.world.readers.push(tool);
  mock.world.drafts.push(drafted(1, tool, {}));
  await orchard.open("projects/prj-orchard/new?draft=1");
  await page.getByRole("radio").first().check();
  await page.getByLabel("Title").fill("Ring later");
  mock.loseAnswers = true;
  mock.slow = 400;
  await page.getByRole("button", { name: "Create task" }).click();
  await search(page, "late");
  const lost = page.getByText("The answer got lost, and the draft is gone.");
  await expect(lost).toBeVisible();
  await page.keyboard.type(" saves");
  await expect(field(page)).toHaveValue("late saves");
  await closeSearch(page);
  // The button that had it went with the draft.
  await expect(title(page)).toBeFocused();
});

test("a question whose button is gone gives its focus to the title", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  artifacts.fill();
  await orchard.open("tasks/t-pays?artifact=art-pull");
  const button = page.getByRole("button", { name: "Open it outside" });
  await button.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const pull = artifacts.all.get("art-pull")!;
  delete pull.link;
  artifacts.changed(pull);
  await expect(page.locator("button[aria-label='Open it outside']")).toHaveCount(0);
  await closeSearch(page);
  await expect(title(page)).toBeFocused();
});

test("the owner goes on in the same field and at the same place when Orchard was started again", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/new");
  const outcome = page.getByLabel("Outcome");
  await outcome.focus();
  await page.keyboard.type("Nothing at night");
  for (let i = 0; i < " at night".length; i++) await page.keyboard.press("ArrowLeft");
  await signInElsewhere(page, orchard);
  await expect(outcome).toBeFocused();
  orchard.mock.dropStreams();
  await expect(page.getByText("this page is from before")).toBeVisible();
  await expect(outcome).toBeFocused();
  await page.keyboard.type(" rings");
  await expect(outcome).toHaveValue("Nothing rings at night");
});

test("whoever goes on elsewhere while Orchard starts again is not brought back to their field", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/new");
  const outcome = page.getByLabel("Outcome");
  await outcome.focus();
  await page.keyboard.type("Nothing rings");
  await signInElsewhere(page, orchard);
  const arrives = await hold(page, "**/api/packs");
  orchard.mock.dropStreams();
  await expect(page.getByText("Loading workflows…")).toBeVisible();
  const above = page.getByRole("main").getByRole("link", { name: "Orchard" });
  await above.focus();
  arrives();
  await expect(outcome).toHaveValue("Nothing rings");
  await page.waitForTimeout(100);
  await expect(above).toBeFocused();
});
