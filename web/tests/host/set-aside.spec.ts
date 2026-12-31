// Guards data: edits that were set aside before the first save stay within reach, also once the task is dropped
import type { Page } from "@playwright/test";
import { beside, dock, more } from "../browser/orchard.ts";
import { expect, test, toApprove, type Orchard } from "./orchard.ts";

test.describe.configure({ timeout: 180_000 });

/** The first edits a file, the second touches none. Neither saves, asks or hands anything in. */
const RUNS = ["append README.md Nothing rings at night\nhang\n", "hang\n"];

async function stopsBoth(page: Page, orchard: Orchard) {
  await toApprove(page, orchard, RUNS);
  await dock(page).getByRole("button", { name: "Approve and start with Stand-in" }).click();
  const begin = page.getByRole("region", { name: "Continue Implement" });
  for (const n of [1, 2]) {
    await page.getByRole("link", { name: /Thread$/ }).click();
    const stop = beside(page, "Thread").getByRole("button", { name: "Stop", exact: true });
    if (n === 1) await expect(beside(page, "Thread")).toContainText("README.md");
    await stop.click();
    await expect(stop).toHaveCount(0);
    await page.getByRole("button", { name: "Close the panel" }).click();
    await expect(begin).toContainText("You stopped it.");
    if (n === 1) {
      await expect(begin.getByRole("link", { name: "See what was set aside" })).toBeVisible();
      const [go, read] = [dock(page).getByRole("button", { name: /^Continue with/ }), page.getByRole("button", { name: "I read what changed" })];
      // The worker may have ended while its card was on screen. Then the page asks to read that first.
      await expect(async () => {
        if (await read.isVisible()) await read.click();
        await expect(go).toBeEnabled({ timeout: 500 });
      }).toPass();
      await go.click();
    }
  }
  await expect(begin.getByRole("link", { name: "See what was set aside" })).toHaveCount(0);
}

test("edits that were set aside before the first save stay within reach after a worker that left none, also once the task is dropped", async ({ page, orchard }) => {
  await stopsBoth(page, orchard);
  const changes = page.getByRole("region", { name: "Changes", exact: true });
  const aside = changes.getByRole("link", { name: "Set aside from worker 1 1 file" });
  const opens = async () => {
    await expect(changes).not.toContainText("Nothing yet");
    await aside.click();
    await expect(beside(page, "Changes")).toContainText("Unfinished edits from after the last save.");
    await expect(beside(page, "Changes")).toContainText("Nothing rings at night");
    const all = page.url();
    const file = beside(page, "Changes").getByRole("link", { name: "README.md", exact: true });
    await file.click();
    await expect(page).not.toHaveURL(all);
    await page.reload();
    await expect(beside(page, "Changes")).toContainText("Nothing rings at night");
    await expect(beside(page, "Changes").getByRole("link", { name: "All files" })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(all);
    await page.getByRole("button", { name: "Close the panel" }).click();
  };
  await opens();
  const form = await more(page, "Drop this task…");
  await form.getByRole("button", { name: "Drop this task" }).click();
  await expect(page.getByRole("main")).toContainText("Dropped");
  await opens();
});
