// Guards rights, tap: a phase is off until the owner switches it on, and later only by another approval
import { fileURLToPath } from "node:url";
import { useRepository, newTask, startLater } from "../browser/orchard.ts";
import { expect, test, toTask } from "./orchard.ts";

test.use({ packs: fileURLToPath(new URL("packs", import.meta.url)) });

test("a phase of the owner’s own workflow is off until they switch it on, and later only by another approval", async ({ page, orchard }) => {
  await orchard.open("projects/new");
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page).toHaveURL(/#\/projects\/(?!new)/);
  const project = /projects\/([^/?]+)/.exec(page.url())![1]!;
  await page.goto(`${orchard.url}#/packs`);
  await page.getByRole("link", { name: /^Ship it/ }).click();
  await page.getByRole("list", { name: "Phases of Ship it" }).getByRole("link", { name: /^“Rollout”/ }).click();
  await expect(page.getByText("Off until you switch it on for a task.")).toBeVisible();
  await newTask(page, project, { title: "Quiet hours", outcome: "At night nothing rings.", workflow: "Ship it" });

  const way = page.getByRole("list", { name: "The way of this task" });
  const box = (name: string) => page.getByRole("region", { name: "Approve r1" }).getByRole("checkbox", { name: new RegExp(`^Include ${name} optional`) });
  // Nobody recommended anything, so all of it is off.
  await expect(box("Rollout")).not.toBeChecked();
  await expect(box("Log check")).toBeDisabled();
  await expect(way).toContainText("Implement");
  await expect(way).not.toContainText("Switch it on");
  await (await startLater(page)).click();
  await expect(page.getByRole("status").getByText("Approved r1. Nothing has started.")).toBeVisible();
  await expect(way).not.toContainText("Switch it on");

  await page.goto(`${page.url().replace(/\?.*/, "")}?show=design`);
  const left = page.getByRole("region", { name: "Optional parts of this task" });
  await expect(left).toContainText("Rollout: left out.");
  await left.getByRole("button", { name: "Change this" }).click();
  await box("Rollout").click();
  await (await startLater(page)).click();
  await expect(way).toContainText("Switch it on");
  await expect(way).not.toContainText("Log check");
  expect(orchard.sent().filter(({ path }) => path.endsWith("/approve")).map(({ body }) => body)).toMatchObject([
    { publication: 0, optional: [{ name: "Rollout", on: false }, { name: "Log check", on: false }] },
    { publication: 1, revision: 1, optional: [{ name: "Rollout", on: true }, { name: "Log check", on: false }] },
  ]);
});

test("one approval keeps exactly the selected reviewers across a reload", async ({ page, orchard }) => {
  await toTask(page, orchard, "Check together");
  const approve = page.getByRole("region", { name: "Approve r1" });
  const reviewer = (name: string) => approve.getByRole("checkbox", { name: "Include " + name + " reviewer" });
  await expect(reviewer("Behaviour")).toBeChecked();
  await expect(reviewer("Coverage")).toBeChecked();
  await expect(reviewer("Guides")).toBeChecked();
  await reviewer("Coverage").click();
  await reviewer("Guides").click();
  await expect(reviewer("Behaviour")).toBeDisabled();
  await reviewer("Guides").click();
  await expect(reviewer("Behaviour")).toBeEnabled();
  expect(orchard.sent().filter(({ path }) => path.endsWith("/approve"))).toHaveLength(0);
  await (await startLater(page)).click();
  await expect(page.getByRole("status").getByText("Approved r1. Nothing has started.")).toBeVisible();
  expect(orchard.sent().filter(({ path }) => path.endsWith("/approve")).map(({ body }) => body)).toMatchObject([
    { optional: [{ name: "Behaviour", on: true }, { name: "Coverage", on: false }, { name: "Guides", on: true }] },
  ]);
  await page.reload();
  const way = page.getByRole("list", { name: "The way of this task" });
  await expect(way).toContainText("Behaviour");
  await expect(way).toContainText("Guides");
  await expect(way).not.toContainText("Coverage");
});
