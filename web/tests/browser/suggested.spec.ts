// Guards tap, data: the tap accepts what is left of the list, and no choice is lost
import type { Page } from "@playwright/test";
import { SEND, audit, effortOf, expect, reads, takes, test, type Orchard } from "./orchard.ts";

const AT = "projects/prj-orchard/proposal";
const [FORMAT, KEPT, BUTTON] = ["Write a month as CSV", "Name the kept edits in the export", "Export button"];
const line = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const picture = (page: Page) => page.getByRole("region", { name: "Where they fit in" });
const card = (page: Page, name: string) => picture(page).getByRole("listitem").filter({ has: page.getByRole("button", { name, exact: true }) });
const decide = (page: Page) => page.getByRole("region", { name: "Your decision" });
const accept = (page: Page) => decide(page).getByRole("button", { name: "Accept and start when ready" });
const changed = (page: Page) => page.getByRole("group", { name: "What changed" });
const brief = (page: Page, name: string) => line(page, name).locator("summary").filter({ hasText: "All about it" });
const leave = (page: Page, name: string) => line(page, name).getByRole("button", { name: "Leave it out" }).click();
const takeBack = (page: Page, name: string) => line(page, name).getByRole("button", { name: "Take it back" });
const phone = () => test.info().project.name === "phone";
const sent = (orchard: Orchard) => orchard.sent().filter(({ path }) => path.startsWith("/api/projects/prj-orchard/proposals"));
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

async function open(orchard: Orchard) {
  orchard.mock.project("prj-orchard").agent = { accountId: "acc-codex" };
  const list = orchard.mock.proposes();
  await orchard.open(AT);
  return list;
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`the suggested tasks stand among those that exist, and a phone says the same in words, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme });
    await open(orchard);
    // The words are there with and without the picture.
    await expect(line(page, FORMAT)).toContainText("“Export button” waits for this one.");
    await expect(line(page, KEPT)).not.toContainText("this one");
    await expect(line(page, BUTTON)).toContainText("Build waits until “Write a month as CSV” is merged.");
    await expect(line(page, BUTTON)).toContainText("Build waits until “Refuse late saves from a stopped worker” is merged.");
    await fits(page);
    await audit(page);
    if (phone()) return void await expect(picture(page)).toBeHidden();
    await expect(picture(page).locator("[data-suggested]")).toHaveCount(3);
    for (const name of [FORMAT, KEPT, BUTTON]) {
      await expect(card(page, name)).toContainText("Suggested");
      await expect(card(page, name)).toHaveCSS("border-style", "dashed");
    }
    // The task that exists leads to its page, and looks as it does on the page of the project.
    const late = picture(page).getByRole("region", { name: "Without an initiative" }).getByRole("listitem").filter({ has: page.getByRole("link") });
    await expect(late.getByRole("link")).toHaveAttribute("href", "#/tasks/t-late");
    // The name of its own initiative is cut to one line, or it covers the title.
    expect((await late.getByRole("paragraph").boundingBox())!.height).toBeLessThan(20);
    await expect(card(page, BUTTON)).toContainText("Waiting for “Write a month as CSV” and “Refuse late saves from a stopped worker”.");
    const button = (await card(page, BUTTON).boundingBox())!;
    for (const before of [late, card(page, FORMAT)]) expect((await before.boundingBox())!.x).toBeLessThan(button.x);
    // Each area has its initiative, as there.
    await expect(picture(page).getByRole("region", { name: "Nothing is lost when a worker stops" })).toContainText(KEPT);
    // Of what exists there only that stands beside it which one of the list waits for.
    await expect(picture(page).getByRole("region", { name: "Nothing is lost when a worker stops" }).locator("[data-task]")).toHaveAttribute("data-task", "t-late");
    await expect(picture(page).getByRole("region", { name: "Without an initiative" }).locator("[data-tie=merge]")).toHaveCount(2);
    await expect(picture(page).getByRole("link", { name: "Look at the whole project" })).toHaveAttribute("href", "#/projects/prj-orchard");
  });
}

test("a task unfolds in place to its whole brief, from its card and with the keyboard", async ({ page, orchard }) => {
  await open(orchard);
  // What the tap approves was on screen, so it is open at first.
  await expect(line(page, FORMAT)).toContainText("A spreadsheet opens it, with one line for each day.");
  await expect(line(page, FORMAT)).toContainText("WorkflowBuild and reviewWaits forNo other task");
  await expect(line(page, FORMAT).getByRole("button", { name: /^Who starts .*: Codex/ })).toBeVisible();
  // Who starts comes from the project here, and with the first one from the Lead.
  await expect(line(page, FORMAT)).toContainText("The Lead suggests this");
  await expect(line(page, KEPT)).toContainText("Project default");
  await expect(line(page, FORMAT)).not.toContainText("Project default");
  await takes(line(page, KEPT), /Claude Code/);
  await expect(line(page, KEPT)).toContainText("Your choice");
  await expect(line(page, KEPT)).not.toContainText("Project default");
  // Another effort of the same account is no more what the Lead suggested.
  await effortOf(line(page, FORMAT), "low");
  await expect(line(page, FORMAT)).toContainText("Your choice");
  await expect(line(page, FORMAT)).not.toContainText("The Lead suggests this");
  await expect(line(page, BUTTON)).not.toContainText("The file has the month on screen.");
  if (phone()) await brief(page, BUTTON).focus();
  else await card(page, BUTTON).getByRole("button", { name: BUTTON }).focus();
  await page.keyboard.press("Enter");
  await expect(line(page, BUTTON)).toContainText("The file has the month on screen.");
  await expect(line(page, BUTTON)).toContainText("Why: “It calls the code that writes the file.”");
  await expect(brief(page, BUTTON)).toBeFocused();
  await expect(brief(page, BUTTON)).toBeInViewport();
  await audit(page);
  await page.keyboard.press("Enter");
  await expect(line(page, BUTTON)).not.toContainText("The file has the month on screen.");
  await fits(page);
  expect(sent(orchard)).toEqual([]);
});

test("the owner leaves out a task, and one tap accepts only what is left", async ({ page, orchard }) => {
  const { mock } = orchard;
  await open(orchard);
  await expect(accept(page)).toHaveAccessibleDescription("");
  await leave(page, FORMAT);
  await expect(line(page, FORMAT)).toContainText("Left out. No task is made of it.");
  await expect(takeBack(page, FORMAT)).toBeFocused();
  // What waits for it could start too early without it.
  await expect(line(page, BUTTON)).toContainText("Left out too, because it waits for “Write a month as CSV”.");
  await expect(line(page, BUTTON).getByRole("button", { name: /Leave|Take/ })).toHaveCount(0);
  await expect(line(page, FORMAT).getByRole("button", { name: /Who starts/ })).toHaveCount(0);
  if (!phone()) for (const name of [FORMAT, BUTTON]) await expect(card(page, name)).toContainText("Left out");
  await expect(decide(page)).toContainText("“Name the kept edits in the export” starts by itself with Codex");
  // Its brief is folded, and can still be read.
  await expect(line(page, FORMAT)).not.toContainText("A spreadsheet opens it");
  await expect(brief(page, FORMAT)).toBeVisible();
  await expect(decide(page)).toContainText("You approve the brief of “Name the kept edits in the export”. “Write a month as CSV” and “Export button” are left out, and no task is made of them.");
  await expect(changed(page)).toHaveCount(0);
  await audit(page);
  await takeBack(page, FORMAT).click();
  await expect(line(page, BUTTON)).toContainText("Build waits until");
  await expect(decide(page)).toContainText("2 of 3 start by themselves with Codex");
  await expect(changed(page), "the owner’s own choice is no news").toHaveCount(0);

  await leave(page, KEPT);
  const before = mock.world.tasks.length;
  await accept(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  const { body } = sent(orchard)[0]!;
  expect(body).toMatchObject({ leaves: ["kept"], starts: [{ key: "format", accountId: "acc-codex" }] });
  expect(mock.world.tasks).toHaveLength(before + 2);
  expect(mock.world.tasks.some(({ title }) => title === KEPT)).toBe(false);
  await expect(page.getByText("2 tasks of this list exist now, and you left out 1.")).toBeVisible();
  await expect(line(page, KEPT)).toContainText("Left out. No task is made of it.");
  await expect(line(page, KEPT).getByRole("link", { name: KEPT })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Leave it out|Take it back/ })).toHaveCount(0);
  await audit(page);
});

test("whoever leaves out nothing sends the same tap as ever, and nobody can accept nothing", async ({ page, orchard }) => {
  await open(orchard);
  for (const name of [FORMAT, KEPT]) await leave(page, name);
  const all = decide(page).getByRole("button", { name: /^Accept/ });
  await expect(all).toHaveAccessibleDescription("Every task is left out. Take one back, or decline the list.");
  await expect(decide(page).getByRole("button", { name: "Decline", exact: true })).toHaveAccessibleDescription("");
  for (const name of [FORMAT, KEPT]) await takeBack(page, name).click();
  await accept(page).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(sent(orchard)[0]!.body).not.toHaveProperty("leaves");
});

test("what is left out can change without news, and holds the tap no longer", async ({ page, orchard }) => {
  const { mock } = orchard;
  const list = await open(orchard);
  const [format, kept] = [list.tasks[0]!, list.tasks[1]!];
  await expect(accept(page)).toHaveAccessibleDescription("");
  kept.design = `## Outcome\n\n${"A line.\n".repeat(2100)}The very end.`;
  mock.changed([], ["prj-orchard"]);
  await changed(page).getByRole("button", { name: "I read what changed" }).click();
  await expect(accept(page)).toHaveAccessibleDescription("First show the whole brief of “Name the kept edits in the export”.");
  await leave(page, KEPT);
  await expect(accept(page)).toHaveAccessibleDescription("");
  kept.flag = "kept-edits";
  await reads(page, "/api/projects/prj-orchard/proposals", () => mock.changed([], ["prj-orchard"]));
  await expect(changed(page)).toHaveCount(0);
  format.flag = "month-export";
  mock.changed([], ["prj-orchard"]);
  await expect(changed(page)).toContainText("Changed while you were here: the flag of “Write a month as CSV”. Nothing was sent.");
  await expect(accept(page)).toHaveAccessibleDescription("Off until you have read what changed.");
});

test("a newer list forgets what was left out of the older one", async ({ page, orchard }) => {
  const list = await open(orchard);
  await leave(page, KEPT);
  orchard.mock.proposes({ tasks: list.tasks });
  await expect(changed(page).last()).toContainText("the list, because the Lead sent a new one");
  await expect(line(page, KEPT).getByRole("button", { name: "Leave it out" })).toBeVisible();
  await expect(takeBack(page, KEPT)).toHaveCount(0);
});

test("the owner asks the Lead to change one task, and what they wrote before stays", async ({ page, orchard }) => {
  await open(orchard);
  await line(page, BUTTON).getByRole("link", { name: "Ask the Lead to change it" }).click();
  const field = page.getByRole("textbox", { name: "Write to the Lead" });
  await expect(field).toHaveValue("About “Export button” in your list of new tasks: ");
  // On a phone the keyboard would cover what was said, so nothing opens it there.
  if (phone()) await field.focus();
  await expect(field).toBeFocused();
  await page.keyboard.type("Put it in the menu.");
  await expect(field).toHaveValue("About “Export button” in your list of new tasks: Put it in the menu.");
  if (phone()) await page.goBack();
  await line(page, KEPT).getByRole("link", { name: "Ask the Lead to change it" }).click();
  await expect(field).toHaveValue("About “Export button” in your list of new tasks: Put it in the menu.\n\nAbout “Name the kept edits in the export” in your list of new tasks: ");
  if (!phone()) await expect(field).toBeFocused();
  expect(sent(orchard)).toEqual([]);
});

test("what one of them waits for through another task stands there too, whatever initiative it is in", async ({ page, orchard }) => {
  test.skip(phone(), "A phone has no picture.");
  const { mock } = orchard;
  const list = mock.proposes();
  delete list.tasks[1]!.initiativeId;
  await orchard.open(AT);
  const area = picture(page).getByRole("region", { name: "Nothing is lost when a worker stops" });
  await expect(picture(page).locator("[data-suggested]")).toHaveCount(3);
  // It stands beside the button already, and there is nothing more to say about it.
  await expect(area).toHaveCount(0);
  await expect(picture(page)).toContainText("7 more open tasks have nothing to do with these.");
  mock.task("t-late").waits = [{ on: "t-aside", until: "done", says: "Build waits until it is done." }];
  mock.changed(["t-late"]);
  await expect(area.locator("[data-task=t-aside]")).toBeVisible();
  await expect(area.locator("[data-task=t-late]")).toBeVisible();
  await expect(area.locator("[data-tie=done]")).toHaveCount(1);
  await expect(picture(page)).toContainText("6 more open tasks have nothing to do with these.");
});

test("one that stays out because of another one says so to whoever takes it back", async ({ page, orchard }) => {
  await open(orchard);
  await leave(page, BUTTON);
  await leave(page, FORMAT);
  await takeBack(page, BUTTON).focus();
  await page.keyboard.press("Enter");
  await expect(line(page, BUTTON).getByText("Left out too, because it waits for “Write a month as CSV”.")).toBeFocused();
  await expect(takeBack(page, BUTTON)).toHaveCount(0);
});

test("Home accepts no task that the owner has left out on the page of the list", async ({ page, orchard }) => {
  const list = orchard.mock.proposes();
  for (const task of list.tasks) {
    task.approves = false;
    delete task.starts;
  }
  const to = (at: string) => page.evaluate((hash) => { location.hash = hash; }, `#/${at}`);
  const row = page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: "3 new tasks" });
  await orchard.open(AT);
  await leave(page, KEPT);
  await expect(decide(page).getByRole("button", { name: "Accept 2 tasks" })).toBeVisible();
  await to("");
  await expect(row).toContainText("You left out some of these. Open the list to decide.");
  await expect(row.getByRole("button", { name: /^Accept/ })).toHaveCount(0);
  await audit(page);
  await to(AT);
  await takeBack(page, KEPT).click();
  await to("");
  await expect(row.getByRole("button", { name: "Accept all 3" })).toBeVisible();
  expect(sent(orchard)).toEqual([]);
});

test("a proposal cannot change the words of a pending send", async ({ page, orchard }) => {
  test.skip(phone(), "The proposal and the Lead are beside each other on a wide page.");
  await open(orchard);
  const shortcut = (title: string) => line(page, title).getByRole("link", { name: "Ask the Lead to change it" });
  await shortcut(BUTTON).click();
  const field = page.getByRole("textbox", { name: "Write to the Lead" });
  await field.fill("Put it in the menu.");
  await page.route("**/lead/messages", (route) => route.request().method() === "POST" ? route.abort() : route.continue());
  await page.getByRole("button", { name: SEND }).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  if (await shortcut(KEPT).isVisible()) await shortcut(KEPT).click();
  await expect(field).toHaveValue("Put it in the menu.");
});
