import type { Page } from "@playwright/test";
import { expect, test } from "./orchard.ts";

/** The demo has a repository of "Acme", where only a bot merges. Each look lets the job of the bot go on. */
test.use({ demo: true });

/** Orchard opens what was added: beside the task, or on a phone as a page of its own. */
async function add(page: Page, link: string) {
  const main = page.getByRole("main");
  const field = page.getByLabel("Paste a link or a path");
  if (!await field.isVisible()) await main.getByText("Add an artifact").click();
  await field.fill(link);
  await page.getByRole("button", { name: "Look what it is" }).click();
  // The owner's rule counts as soon as it is there, so this stands before the tap.
  await expect(page.getByText("Merge with the bot then happens by itself right away, by your rule.")).toBeVisible();
  await page.getByRole("button", { name: "Add it to this task" }).click();
}

test("the owner adds what a bot has to merge, and reads why it failed and what comes next", async ({ page, start }) => {
  // Without the proxy, because a panel comes only from the Host's own port.
  const { url, link } = await start();
  await page.goto(await link());
  const main = page.getByRole("main");
  await expect(main).toBeVisible();
  await page.goto(`${url}#/projects`);
  await main.getByRole("link", { name: "Tide" }).click();
  await main.getByRole("link", { name: "Show hours in long durations" }).click();
  await expect(main.getByText("long-times").first()).toBeVisible();
  const task = page.url();
  const lookUntil = async (text: RegExp) => {
    await expect(async () => {
      await main.getByRole("button", { name: "Look again" }).click();
      await expect(main.getByText(text).first()).toBeVisible({ timeout: 500 });
    }).toPass();
  };

  await add(page, "https://github.com/acme/site/pull/41");
  await expect(main.getByRole("heading", { name: "Show the timer on the first page" })).toBeVisible();
  await lookUntil(/It looks like a fault of the machines/);
  await expect(main.getByText(/Orchard asks again/).first()).toBeVisible();

  await page.goto(task);
  await add(page, "https://github.com/acme/site/pull/42");
  await expect(main.getByRole("heading", { name: "Let visitors choose a sound" })).toBeVisible();
  await lookUntil(/Another try would fail as well/);
  await expect(main.getByText(/Orchard asks again/)).toHaveCount(0);
});
