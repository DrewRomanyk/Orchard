// Guards rights, tap: a design is approved without a draft where nobody can open one
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { dock, startLater } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

/** What opens and pushes it is tried in `journeys/draft-from-a-design.rs`, with a stand-in for GitHub. */
test("without a kind that opens one the design is approved all the same, and the owner reads why no draft comes", async ({ page, orchard }) => {
  execFileSync("git", ["clone", "--quiet", "--bare", orchard.repo, join(orchard.dir, "scripts", "upstreams/github.com/tide/timer.git")]);
  await orchard.open("projects/new");
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.locator("h1")).toHaveText("Bells");
  const project = page.url().split("/projects/")[1]!;
  await page.goto(`${orchard.url}#/projects/${project}/settings`);
  await page.getByRole("button", { name: "Change where it is on GitHub" }).click();
  await page.getByLabel("Repository on GitHub").fill("tide/timer");
  await page.getByLabel("Branch you merge into").fill("main");
  await page.getByRole("button", { name: "Read this branch" }).click();
  await expect(page.getByRole("region", { name: "On GitHub" })).toContainText("Orchard reads the branch main of github.com/tide/timer.");

  await page.goto(`${orchard.url}#/projects/${project}/write`);
  await page.getByLabel("Title").fill("Quiet hours");
  await page.getByLabel("Outcome").fill("At night nothing rings.");
  await page.getByRole("radio", { name: /^Build a change/ }).check();
  await page.getByRole("button", { name: "Create task" }).click();
  const main = page.getByRole("main");
  await expect(main).toContainText("No draft opens by itself. No kind of artifact opens pull requests here.");
  await (await startLater(page)).click();
  await expect(main.getByText(/approved by you/).first()).toBeVisible();
  await expect(dock(page).getByRole("button", { name: /^Approve/ })).toHaveCount(0);
});
