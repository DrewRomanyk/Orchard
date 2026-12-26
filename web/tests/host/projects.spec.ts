import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pick } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

// A project against the real Host, from its folder to its end: chosen, archived, brought back, and deleted.

test("a repository is chosen from its folder and brings its checks, comes back from the archive, and is deleted without its folder", async ({ page, orchard, wrong }) => {
  writeFileSync(join(orchard.repo, "Cargo.toml"), "[package]\n");
  mkdirSync(join(orchard.dir, "notes"));
  await orchard.open("projects/new");
  await page.getByLabel("Repository folder").fill(`${orchard.dir}/`);
  const folders = page.getByRole("region", { name: "Folders" });
  // Repositories stand first.
  await expect(folders.getByRole("listitem").first()).toContainText("Git repository");
  await expect(folders.getByRole("button", { name: "notes" })).toBeVisible();
  await folders.getByRole("button", { name: /^repo/ }).click();
  await expect(page.getByLabel("Repository folder")).toHaveValue(orchard.repo);
  await expect(page.getByRole("region", { name: "Checks" })).toContainText("cargo test");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.locator("h1")).toHaveText("Bells");
  const id = /projects\/([^/?]+)/.exec(page.url())![1]!;

  await pick(page, "Archive");
  const archived = page.getByRole("region", { name: "Just archived" });
  await expect(archived).toContainText("Bells is archived.");
  await archived.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("h1")).toHaveText("Bells");
  await expect(page.getByRole("heading", { name: "Paused" })).toBeVisible();

  await pick(page, "Archive");
  await expect(archived).toBeVisible();
  const kept = () => readdirSync(join(orchard.dir, "data"), { recursive: true, encoding: "utf8" }).filter((path) => path.split("/").some((part) => part.startsWith(id)));
  await page.goto(`${orchard.url}#/projects`);
  await page.getByRole("button", { name: "Delete…" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete Bells?" });
  await dialog.getByRole("textbox").fill("Bells");
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("region", { name: "Archived" })).toHaveCount(0);
  expect(kept()).toEqual([]);
  expect(existsSync(join(orchard.repo, "README.md"))).toBe(true);
  expect(execFileSync("git", ["log", "--format=%s"], { cwd: orchard.repo, encoding: "utf8" })).toBe("Bells\n");
  // Its folder can be added again, as if it had never been there.
  await page.goto(`${orchard.url}#/projects/new`);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await expect(page.getByRole("button", { name: "Add project" })).toHaveAttribute("aria-disabled", "false");
  // The folder around it is no repository, which the page asked while it was in the field. And the page of the project can
  // look at it once more between the archive and the way home.
  const expected = [/^404 .*\/api\/repository\?/, new RegExp(`^422 .*/api/projects/${id}/(archive|pause|lead/messages)$`)];
  wrong.splice(0, wrong.length, ...wrong.filter((what) => !expected.some((one) => one.test(what))));
});
