// Guards leaves, tap: what a worker attached is shown closed, and then accepted
import type { Page } from "@playwright/test";
import { audit, dock, made, step } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

test.use({ prepared: true });

const shows = (page: Page) => page.getByRole("region", { name: "What the worker shows" });
const widths = (page: Page) => page.locator("img").evaluateAll((all) => all.map((one) => (one as HTMLImageElement).naturalWidth));

/** The played worker took both pictures of the page of its project, one before its change and one after it. */
test("the owner opens what a worker attached, before and after, and accepts", async ({ page, orchard }) => {
  await orchard.open("needs-you");
  await page.getByRole("main").getByRole("link", { name: "Result:" }).click();
  await page.getByRole("link", { name: "Open task" }).click();
  // The page begins with where the task stands. One tap from there stands the result, which begins with its proof.
  await page.getByRole("button", { name: "Read it below" }).click();
  await expect(shows(page)).toBeInViewport();
  await expect.poll(() => widths(page)).toEqual([720, 720]);
  // The decision is on the screen with it, on a phone too.
  await expect(dock(page).getByRole("button", { name: "Ask for changes" })).toBeInViewport();

  const claim = "Each class says whether it still has places";
  await shows(page).getByRole("button", { name: `See it large: ${claim}` }).click();
  const large = page.getByRole("dialog", { name: claim });
  await expect(large.getByRole("img", { name: claim })).toBeVisible();
  await expect(large).toContainText("For: Without signing in, each class says “Places free”, “3 places left” or “Full”.");
  await large.getByRole("slider").fill("100");
  await expect(large.getByText("Before", { exact: true })).toBeVisible();
  await expect(large.getByText("Now", { exact: true })).toBeHidden();
  await audit(page);
  await large.getByRole("button", { name: "Close" }).click();

  // One check of this project fails on purpose, so the page asks again.
  await dock(page).getByRole("button", { name: "Accept despite the checks…" }).click();
  await dock(page).getByRole("button", { name: "Accept despite the checks", exact: true }).click();
  await expect(step(page, "Implement")).toHaveText(/^Implement.*, done$/);
  expect(orchard.sent().find(({ path }) => path.endsWith("/result"))!.body).toMatchObject({ decision: "accept", despiteChecks: true });

  // What it was accepted by stays with it. The page goes on to the next phase by itself first.
  await expect(step(page, "Verify")).toHaveAttribute("aria-current", "step");
  // The news of the decision can be here before the answer to the tap. Only that leaves the address of the result, and folds it.
  await expect(page).not.toHaveURL(/[?&]phase=/);
  await made(page, "Implement");
  await expect(shows(page)).toBeVisible();
  await expect.poll(() => widths(page)).toEqual([720, 720]);
});
