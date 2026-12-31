// Guards tap, data: edits survive another save and restoring creates a version
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { useRepository, newTask } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

test.use({ packs: fileURLToPath(new URL("packs", import.meta.url)) });

test("the owner’s own workflow has a page, which says how many of their tasks use it", async ({ page, orchard }) => {
  await orchard.open("projects/new");
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page).toHaveURL(/#\/projects\/(?!new)/);
  const project = /projects\/([^/?]+)/.exec(page.url())![1]!;

  await page.goto(`${orchard.url}#/packs`);
  const row = page.getByRole("link", { name: /^Ship it/ });
  await expect(row).toContainText("Rollout, optional, 2 steps");
  await expect(row).toContainText("No open task");

  await newTask(page, project, { title: "Quiet hours", outcome: "At night nothing rings.", workflow: "Ship it" });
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

test("edit a copy, compare two editors and restore the supplied steps", async ({ page, orchard }) => {
  await orchard.open("packs");
  await page.getByRole("link", { name: /^Build a change/ }).click();
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
  await button("Edit a copy").click();
  await expect(button("Add a read-only step to Design")).toHaveCount(0);
  await button(/^Implement/).click();
  await page.getByRole("textbox", { name: "Instruction", exact: true }).fill("Keep both doors open.");
  await button("Add a read-only step to Build").click();
  await page.getByRole("textbox", { name: "Instruction", exact: true }).fill("Read the tests.");
  await page.getByRole("textbox", { name: "Done when", exact: true }).fill("Name the tests.");
  await button("Move up").click();
  await page.getByText("Compare with the original", { exact: true }).click();
  await expect(page.locator("details").getByText("Read the tests.", { exact: true })).toBeVisible();
  await button("Save new version").click();
  await expect(page.getByText(/All projects · Version 1/)).toBeVisible();
  await button("Edit a copy").click();
  await button(/^Read through/).click();
  await button("Remove").click();
  await button(/^Implement/).click();
  await page.getByRole("textbox", { name: "Instruction", exact: true }).fill("Keep my edit.");

  const other = await page.context().newPage();
  try {
    await other.goto(page.url());
    await other.getByText("Compare with the supplied version", { exact: true }).click();
    await other.getByRole("button", { name: "Restore supplied version" }).click();
    await expect(other.getByText(/All projects · Version 2/)).toBeVisible();
    await expect(page.getByText(/Your edits are here/)).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Instruction", exact: true })).toHaveValue("Keep my edit.");
    await page.getByText("Compare with the latest version", { exact: true }).click();
    await button("Use the latest version as the base").click();
    await button("Save new version").click();
    await expect(page.getByText(/All projects · Version 3/)).toBeVisible();
    await expect(button(/^Read through/)).toHaveCount(0);
  } finally {
    await other.close();
  }
});

test("the count includes another project's task even when this copy has never been used", async ({ page, orchard }) => {
  const second = join(orchard.dir, "second");
  execFileSync("git", ["clone", "--quiet", orchard.repo, second]);
  await orchard.open("projects/new");
  for (const [name, folder] of [["Bells", orchard.repo], ["Lights", second]] as const) {
    await page.goto(`${orchard.url}#/projects/new`);
    await useRepository(page);
    await page.getByLabel("Repository folder").fill(folder);
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByRole("button", { name: "Add project" }).click();
    await expect(page).toHaveURL(/#\/projects\/(?!new)/);
    if (name === "Bells") {
      const project = /projects\/([^/?]+)/.exec(page.url())![1]!;
      await newTask(page, project, { title: "Quiet hours", outcome: "At night nothing rings.", workflow: "Build a change" });
    }
  }
  await page.goto(`${orchard.url}#/packs`);
  await page.getByRole("link", { name: /^Build a change/ }).click();
  await page.getByRole("radio", { name: "Lights" }).check();
  await page.getByRole("button", { name: "Edit a copy" }).click();
  await page.getByRole("button", { name: /^Implement/ }).click();
  await page.getByRole("textbox", { name: "Instruction", exact: true }).fill("Only change the lights.");
  await page.getByText("Compare with the original", { exact: true }).click();
  await page.getByRole("button", { name: "Save new version" }).click();
  await expect(page.getByText(/Project copy · Version 1/)).toBeVisible();
  await expect(page.getByText(/All projects and versions · 1 open task uses it/)).toBeVisible();
});
