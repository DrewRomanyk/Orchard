// Guards tap, data: one tap makes all of a project or nothing
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { useRepository, addProject, takes } from "../browser/orchard.ts";
import { expect, loses, test, type Orchard } from "./orchard.ts";

// A new project against the real Host: one tap makes its folder and starts its Lead, or leaves nothing behind.

const wish = (page: Page) => page.getByLabel("What should be done?");
const create = (page: Page) => page.getByRole("button", { name: "Create and send" });
const git = (repo: string, ...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
const taps = (orchard: Orchard) => orchard.sent().filter(({ path }) => path === "/api/beginnings");

/** With a project already, so that a new folder goes beside it, into the folder of this test. */
async function begin(page: Page, orchard: Orchard) {
  orchard.script("lead", 'call take_messages {}\ncall reply_to_owner {"answers": 1, "text": "What do you cook?"}\ncall finish {"note": "Asked"}\nfinish\n');
  await orchard.open("projects/new");
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.locator("h1")).toHaveText("Bells");
  await page.goto(`${orchard.url}${new URL(page.url()).hash}/new`);
  await wish(page).fill("Build me a recipe box");
  await addProject(page);
  await page.getByLabel("Name", { exact: true }).fill("Recipe box");
  await expect(page.locator("#new-project-what")).toContainText(join(orchard.dir, "recipe-box"));
  await takes(page, /^Stand-in/);
}

test("one tap makes a folder with a repository beside the others, and the Lead answers", async ({ page, orchard }) => {
  await begin(page, orchard);
  const folder = join(orchard.dir, "recipe-box");
  expect(existsSync(folder)).toBe(false);
  await create(page).click();
  await expect(page.getByText("What do you cook?")).toBeVisible();
  expect(taps(orchard)).toHaveLength(1);
  expect(git(folder, "symbolic-ref", "--short", "HEAD")).toBe("main");
  expect(git(folder, "status", "--porcelain")).toBe("");
  expect(git(folder, "remote")).toBe("");
  // It is an ordinary project from then on.
  const id = /projects\/([^/?]+)/.exec(page.url())![1]!;
  await page.goto(`${orchard.url}#/projects/${id}/settings`);
  await expect(page.getByRole("main")).toContainText(folder);
});

test("a tap whose answer got lost makes nothing twice", async ({ page, orchard }) => {
  await begin(page, orchard);
  await loses(page, orchard, "/api/beginnings", () => create(page).click());
  expect(existsSync(join(orchard.dir, "recipe-box"))).toBe(true);
  // The page finds what became of it by itself, or the owner taps again before that.
  const lead = page.getByText("What do you cook?");
  await expect(async () => {
    if (await create(page).isVisible()) await create(page).click({ timeout: 500 });
    await expect(lead).toBeVisible({ timeout: 1000 });
  }).toPass();
  expect(readdirSync(orchard.dir).filter((name) => name.startsWith("recipe-box"))).toEqual(["recipe-box"]);
  expect(new Set(taps(orchard).map(({ body }) => JSON.stringify(body))).size).toBe(1);
  await expect(page.getByRole("group", { name: "You" })).toHaveCount(1);
});

test("a folder that somebody filled meanwhile is left as it is, and the words stay", async ({ page, orchard, wrong }) => {
  await begin(page, orchard);
  const folder = join(orchard.dir, "recipe-box");
  mkdirSync(folder);
  writeFileSync(join(folder, "soup.txt"), "Mine\n");
  await create(page).click();
  await expect(page.getByRole("alert")).toContainText(`There is already something at ${folder}.`);
  await expect(wish(page)).toHaveValue("Build me a recipe box");
  expect(readdirSync(folder)).toEqual(["soup.txt"]);
  await expect(page.locator("#new-project-what")).toContainText(`${folder}-2`);
  await page.getByRole("button", { name: "I read what changed" }).click();
  await create(page).click();
  await expect(page.getByText("What do you cook?")).toBeVisible();
  expect(readdirSync(folder)).toEqual(["soup.txt"]);
  expect(existsSync(`${folder}-2/.git`)).toBe(true);
  wrong.splice(0, wrong.length, ...wrong.filter((what) => !/^(409|422) .*\/api\/beginnings$/.test(what)));
});

test("create alone needs only a name and a free destination, even after a lost answer", async ({ page, orchard }) => {
  const folder = join(orchard.dir, "new");
  await orchard.open("projects/new");
  const name = page.getByLabel("Name", { exact: true });
  const add = page.getByRole("button", { name: "Create project", exact: true });
  await expect(add).toHaveAttribute("aria-disabled", "true");
  await name.fill("  Bells  ");
  const more = page.locator("summary").filter({ hasText: "More details" });
  await more.press("Enter");
  await page.getByLabel("New folder").fill(folder);
  await more.press("Enter");
  await expect(page.locator("#new-project-what")).toHaveText(`New local repository ${folder} · main`);
  await loses(page, orchard, "/api/new-folder", () => add.click());
  await expect(page.getByText(/It is not known whether this project was created/)).toBeVisible();
  await page.reload();
  await expect(name).toBeDisabled();
  await add.click();
  await expect(page.locator("h1")).toHaveText("Bells");
  const made = orchard.sent().filter(({ path }) => path === "/api/new-folder");
  expect(made).toHaveLength(2);
  expect(made[1]).toEqual(made[0]);
  expect(made[0]!.body).toEqual({ requestId: expect.any(String), name: "Bells", folder });
  expect(taps(orchard)).toEqual([]);
  expect(git(folder, "remote")).toBe("");
  expect(git(folder, "branch", "--show-current")).toBe("main");
  await page.goto(`${orchard.url}#/projects/new`);
  await expect(name).toHaveValue("");
});

test("a local checkout and the task go to the chosen Lead together with the optional context", async ({ page, orchard }) => {
  orchard.script("lead", 'call take_messages {}\ncall reply_to_owner {"answers": 1, "text": "Ready to plan."}\ncall finish {"note": "Read"}\nfinish\n');
  writeFileSync(join(orchard.repo, "Cargo.toml"), "[package]\n");
  await orchard.open("new");
  await wish(page).fill("Plan the move.");
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await expect(page.getByRole("region", { name: "Checks" })).toContainText("cargo test");
  const name = page.getByLabel("Name", { exact: true });
  await expect(name).toHaveValue("");
  await name.fill("Chimes");
  await page.getByLabel("Context for the Lead").fill("Keep the settings.");
  await page.getByText("More details", { exact: true }).click();
  await expect(page.locator("#new-project-what")).toHaveText(`Local repository ${orchard.repo} · main`);
  await takes(page, /^Stand-in/);
  await create(page).click();
  await expect(page.getByText("Ready to plan.")).toBeVisible();
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/beginnings"]);
  expect(taps(orchard)[0]!.body).toMatchObject({
    project: { name: "Chimes", folder: orchard.repo, checkout: { base: "main", git: join(orchard.repo, ".git"), checks: expect.any(Array) } },
    text: "Plan the move.\n\nKeep the settings.",
  });
  expect(git(orchard.repo, "status", "--porcelain")).toBe("?? Cargo.toml");
});
