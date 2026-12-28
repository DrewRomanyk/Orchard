import { fileURLToPath } from "node:url";
import { dock } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

test.use({ packs: fileURLToPath(new URL("packs", import.meta.url)) });

test("a phase of the owner’s own workflow is off until they switch it on, and later only by another approval", async ({ page, orchard }) => {
  await orchard.open("projects/new");
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page).toHaveURL(/#\/projects\/(?!new)/);
  const project = /projects\/([^/?]+)/.exec(page.url())![1]!;
  await page.goto(`${orchard.url}#/projects/${project}/write`);
  await page.getByLabel("Title").fill("Quiet hours");
  await page.getByLabel("Outcome").fill("At night nothing rings.");
  await page.getByRole("radio", { name: /^Ship it/ }).check();
  await expect(page.getByText("Phases: Implement, then Switch it on (optional), then Log check (optional)")).toBeVisible();
  await page.getByRole("button", { name: "Create task" }).click();

  const way = page.getByRole("list", { name: "The way of this task" });
  const box = (name: string) => page.getByRole("region", { name: "Approve r1" }).getByRole("checkbox", { name: new RegExp(`^${name} optional`) });
  // Nobody recommended anything, so all of it is off.
  await expect(box("Rollout")).not.toBeChecked();
  await expect(box("Log check")).toBeDisabled();
  await expect(way).toContainText("Implement");
  await expect(way).not.toContainText("Switch it on");
  await dock(page).getByRole("button", { name: "Other ways" }).click();
  await page.getByRole("menuitemradio", { name: "Approve, start later" }).click();
  await dock(page).getByRole("button", { name: "Approve, start later" }).click();
  await expect(page.getByRole("status").getByText("Approved r1. Nothing has started.")).toBeVisible();
  await expect(way).not.toContainText("Switch it on");

  await page.goto(`${page.url().replace(/\?.*/, "")}?show=design`);
  const left = page.getByRole("region", { name: "What this task can leave out" });
  await expect(left).toContainText("Rollout: left out.");
  await left.getByRole("button", { name: "Change this" }).click();
  await box("Rollout").click();
  await dock(page).getByRole("button", { name: "Other ways" }).click();
  await page.getByRole("menuitemradio", { name: "Approve, start later" }).click();
  await dock(page).getByRole("button", { name: "Approve, start later" }).click();
  await expect(way).toContainText("Switch it on");
  await expect(way).not.toContainText("Log check");
  expect(orchard.sent().filter(({ path }) => path.endsWith("/approve")).map(({ body }) => body)).toMatchObject([
    { publication: 0, optional: [{ name: "Rollout", on: false }, { name: "Log check", on: false }] },
    { publication: 1, revision: 1, optional: [{ name: "Rollout", on: true }, { name: "Log check", on: false }] },
  ]);
});
