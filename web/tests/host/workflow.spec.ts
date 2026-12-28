import { fileURLToPath } from "node:url";
import { expect, test } from "./orchard.ts";

test.use({ packs: fileURLToPath(new URL("packs", import.meta.url)) });

test("the owner’s own workflow has a page, which says how many of their tasks use it", async ({ page, orchard }) => {
  await orchard.open("projects/new");
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page).toHaveURL(/#\/projects\/(?!new)/);
  const project = /projects\/([^/?]+)/.exec(page.url())![1]!;

  await page.goto(`${orchard.url}#/packs`);
  const row = page.getByRole("link", { name: /^Ship it/ });
  await expect(row).toContainText("Rollout, optional, 2 steps");
  await expect(row).toContainText("No open task");

  await page.goto(`${orchard.url}#/projects/${project}/write`);
  await page.getByLabel("Title").fill("Quiet hours");
  await page.getByLabel("Outcome").fill("At night nothing rings.");
  await page.getByRole("radio", { name: /^Ship it/ }).check();
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByRole("list", { name: "The way of this task" })).toBeVisible();

  // The page hears of the new task by itself.
  await page.goto(`${orchard.url}#/packs`);
  await expect(row).toContainText("1 open task");
  await row.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ship it");
  await expect(page.locator("#main")).toContainText("1 open task uses it.");
  await page.getByRole("list", { name: "Phases of Ship it" }).getByRole("link", { name: /^“Switch it on”/ }).click();
  await expect(page.getByText("Prepare the flag.")).toBeVisible();
  await expect(page.getByText("The flag is off for everybody.")).toBeVisible();
  // The project has no Lead, so there is nothing to change about who accepts.
  await expect(page.getByRole("link", { name: "Choose a Lead for Bells" })).toBeVisible();
});
