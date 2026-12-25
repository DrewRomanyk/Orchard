import type { Page } from "@playwright/test";
import { audit, expect, sidebar, test } from "./orchard.ts";

const row = async (page: Page, id: string) => (await sidebar(page)).locator(`[data-thread="${id}"]`);
const closeDrawer = async (page: Page) => { if (test.info().project.name === "phone") await page.keyboard.press("Escape"); };
const NAME = "Should a finished task still show its log?";

test("the owner puts a thread away, finds it again, and takes it back", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await page.getByRole("button", { name: "Put away" }).click();
  await expect(page.getByText(/^You put this thread away at/)).toBeVisible();
  await audit(page);
  expect(orchard.sent().filter(({ path }) => path.endsWith("/away")).map(({ body }) => body)).toEqual([expect.objectContaining({ newest: 2, away: true })]);
  // What the owner just did themselves is no news to them, so they can change their mind right there.
  await expect(page.getByText("Changed while you were here")).toHaveCount(0);
  await page.getByRole("button", { name: "Take it back" }).click();
  await expect(page.getByText(/^You put this thread away at/)).toHaveCount(0);
  await page.getByRole("button", { name: "Put away" }).click();
  await expect(page.getByText(/^You put this thread away at/)).toBeVisible();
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
  await page.getByRole("button", { name: "Take it back" }).click();
  await expect(page.getByRole("button", { name: "Put away" })).toBeVisible();
  await page.goto(`${orchard.url}#/threads`);
  await expect(await row(page, "h1")).toBeVisible();
});

test("a message without an answer asks for nothing while its thread is away, and an agent at work keeps it here", async ({ page, orchard }) => {
  const one = orchard.mock.threads.start({ text: "Think about it", accountId: "acc-codex" });
  await orchard.open(`threads/${one.id}`);
  await expect(page.getByRole("button", { name: "Stop the agent" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Put away" })).toHaveCount(0);
  orchard.mock.threads.ends(one, "lost", "Orchard ended while it ran.");
  orchard.mock.changed([], [], [one.id]);
  await expect((await sidebar(page)).getByRole("link", { name: "Needs you" })).toHaveText("Needs you9");
  await closeDrawer(page);
  await page.getByRole("button", { name: "Put away" }).click();
  await expect(page.getByText(/^You put this thread away at/)).toBeVisible();
  await expect((await sidebar(page)).getByRole("link", { name: "Needs you" })).toHaveText("Needs you8");
});

test("an answer that comes is no reason to ask again, and whatever is written later brings the thread back", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await expect(page.getByRole("button", { name: "Put away" })).toBeVisible();
  orchard.mock.agentReplies("h1", "Or not at all.");
  await expect(page.getByRole("log").getByText("Or not at all.")).toBeVisible();
  await expect(page.getByText("Changed while you were here")).toHaveCount(0);
  await page.getByRole("button", { name: "Put away" }).click();
  await expect(page.getByText(/^You put this thread away at/)).toBeVisible();
  expect(orchard.sent().filter(({ path }) => path.endsWith("/away")).map(({ body }) => body)).toEqual([expect.objectContaining({ newest: orchard.mock.thread("h1").talk.at(-1)!.n, away: true })]);
  await page.goto(`${orchard.url}#/threads`);
  await expect(page.getByText("Put away (1)")).toBeVisible();
  orchard.mock.agentReplies("h1", "One more thought.");
  await expect(page.getByText("Put away (1)")).toHaveCount(0);
  await expect(await row(page, "h1")).toHaveAccessibleName(/, new answer$/);
  await closeDrawer(page);
});

test("a message that brings back the open thread is named before it can be put away again", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await page.getByRole("button", { name: "Put away" }).click();
  await expect(page.getByRole("button", { name: "Take it back" })).toBeVisible();
  orchard.mock.agentReplies("h1", "Or not at all.");
  await expect(page.getByText("the thread, which has a new message and is back")).toBeVisible();
  await expect(page.getByRole("button", { name: "Put away" })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await page.getByRole("button", { name: "Put away" }).click();
  await expect(page.getByText(/^You put this thread away at/)).toBeVisible();
});
