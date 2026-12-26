import type { Page } from "@playwright/test";
import { audit, expect, sidebar, test } from "./orchard.ts";

const row = async (page: Page, id: string) => (await sidebar(page)).locator(`[data-thread="${id}"]`);
const closeDrawer = async (page: Page) => { if (test.info().project.name === "phone") await page.keyboard.press("Escape"); };
/** What stands behind "…". */
const more = async (page: Page, name: "Put away" | "Take it back") => {
  await page.getByRole("button", { name: "More about this thread" }).click();
  await page.getByRole("menuitem", { name }).click();
};
const NAME = "Should a finished task still show its log?";

test("the owner puts a thread away, finds it again, and takes it back", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await more(page, "Put away");
  await expect(page.getByText("Put away. A message brings it back.")).toBeVisible();
  await audit(page);
  expect(orchard.sent().filter(({ path }) => path.endsWith("/away")).map(({ body }) => body)).toEqual([expect.objectContaining({ newest: 2, away: true })]);
  // What the owner just did themselves is no news to them, so they can change their mind right there.
  await expect(page.getByText("Changed while you were here")).toHaveCount(0);
  await more(page, "Take it back");
  await expect(page.getByText("Put away. A message brings it back.")).toHaveCount(0);
  await more(page, "Put away");
  await expect(page.getByText("Put away. A message brings it back.")).toBeVisible();
  expect(orchard.sent().filter(({ path }) => path.endsWith("/away")).map(({ body }) => (body as { away: boolean }).away)).toEqual([true, false, true]);
  // It stands in the sidebar only while it is open.
  await expect(await row(page, "h1")).toHaveAttribute("aria-current", "page");
  await closeDrawer(page);
  await page.goto(`${orchard.url}#/threads`);
  await expect(await row(page, "h2")).toBeVisible();
  await expect(await row(page, "h1")).toHaveCount(0);
  await closeDrawer(page);
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: new RegExp(`^${NAME.slice(0, 20)}`) })).toHaveCount(0);
  await main.getByText("Put away (1)").click();
  await audit(page);
  await main.getByRole("link", { name: new RegExp(`^${NAME.slice(0, 20)}`) }).click();
  await more(page, "Take it back");
  await expect(page.getByText("Put away. A message brings it back.")).toHaveCount(0);
  await page.goto(`${orchard.url}#/threads`);
  await expect(await row(page, "h1")).toBeVisible();
});

test("a message without an answer asks for nothing while its thread is away, and an agent at work keeps it here", async ({ page, orchard }) => {
  const one = orchard.mock.threads.start({ text: "Think about it", accountId: "acc-codex" });
  await orchard.open(`threads/${one.id}`);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "More about this thread" }).click();
  await expect(page.getByRole("menuitem", { name: "Turn into a task" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Put away" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  orchard.mock.threads.ends(one, "lost", "Orchard ended while it ran.");
  orchard.mock.changed([], [], [one.id]);
  await expect((await sidebar(page)).getByRole("link", { name: "Needs you" })).toHaveText("Needs you9");
  await closeDrawer(page);
  await more(page, "Put away");
  await expect(page.getByText("Put away. A message brings it back.")).toBeVisible();
  await expect((await sidebar(page)).getByRole("link", { name: "Needs you" })).toHaveText("Needs you8");
});

test("an answer that comes is no reason to ask again, and whatever is written later brings the thread back", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await expect(page.locator("h1")).toHaveText(NAME);
  orchard.mock.agentReplies("h1", "Or not at all.");
  await expect(page.getByRole("log").getByText("Or not at all.")).toBeVisible();
  await expect(page.getByText("Changed while you were here")).toHaveCount(0);
  await more(page, "Put away");
  await expect(page.getByText("Put away. A message brings it back.")).toBeVisible();
  expect(orchard.sent().filter(({ path }) => path.endsWith("/away")).map(({ body }) => body)).toEqual([expect.objectContaining({ newest: orchard.mock.thread("h1").talk.at(-1)!.n, away: true })]);
  await page.goto(`${orchard.url}#/threads`);
  await expect(page.getByText("Put away (1)")).toBeVisible();
  orchard.mock.agentReplies("h1", "One more thought.");
  await expect(page.getByText("Put away (1)")).toHaveCount(0);
  await expect(await row(page, "h1")).toHaveAccessibleName(/, new answer$/);
  await closeDrawer(page);
});

test("a message that brings the open thread back while its menu is open is not put away with the same tap", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await more(page, "Put away");
  await expect(page.getByText("Put away. A message brings it back.")).toBeVisible();
  await page.getByRole("button", { name: "More about this thread" }).click();
  const back = page.getByRole("menuitem", { name: "Take it back" });
  await expect(back).toBeVisible();
  orchard.mock.agentReplies("h1", "Or not at all.");
  const away = page.getByRole("menuitem", { name: "Put away" });
  await expect(away).toBeVisible();
  await away.click();
  await page.waitForTimeout(200);
  const asked = () => orchard.sent().filter(({ path }) => path.endsWith("/away")).length;
  expect(asked()).toBe(1);
  await more(page, "Put away");
  await expect.poll(asked).toBe(2);
});
