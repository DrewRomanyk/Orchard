// Guards tap: the demo waits for an answer and then for approval before it builds
import { asksFor, chosen, step } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

test.use({ demo: true });
test("a larger wish in a new project gets a question and a reviewed design before Build", async ({ page, start }) => {
  test.setTimeout(180_000);
  const { url, link } = await start();
  await page.goto(await link());
  await expect(page.locator("#main")).toBeVisible();
  await page.goto(`${url}#/new`);
  const wish = "Design a calendar for group bookings";
  await page.getByLabel("Name", { exact: true }).fill("Group bookings");
  await page.getByLabel("What should be done?").fill(wish);
  // The suggested path moves the picker. Let it arrive before tapping a row.
  await expect(page.locator("#new-project-what")).toContainText("/group-bookings");
  await asksFor(page, "GPT-6.2 Sol");
  await expect(chosen(page)).toHaveAccessibleName(/GPT-6\.2 Sol/);
  const create = page.getByRole("button", { name: "Create and send" });
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page.getByRole("log", { name: "What you and the Lead wrote" })).toContainText("I left you a list");
  await page.goto(`${url}#/needs-you`);
  const main = page.getByRole("main");
  await main.getByRole("row").filter({ hasText: wish }).getByRole("link").click();
  await expect(main).toContainText("Build a change");
  await asksFor(page, "GPT-6.2 Sol");
  await page.getByRole("button", { name: "Accept and start when ready" }).click();
  await main.getByRole("link", { name: wish }).click();
  await expect(step(page, "Align")).toHaveText(/needs you$/);
  const answer = "Show local time in Berlin.";
  await main.getByRole("radio", { name: "Something else" }).check();
  await main.getByLabel("Your answer in your own words").fill(answer);
  await page.getByRole("button", { name: "Answer and continue" }).click();
  await expect(page.getByRole("region", { name: "Approve v1" })).toBeVisible();
  await expect(step(page, "Align")).toHaveText(/1 question.*done$/);
  await expect(main).toContainText(`First case: ${answer}`);
  await expect(main).toContainText("The review of v1: it found nothing to repair.");
  await page.getByRole("button", { name: "Approve the design and start Build" }).click();
  await expect(main.getByRole("region", { name: "Result of Implement" })).toBeVisible();
});
