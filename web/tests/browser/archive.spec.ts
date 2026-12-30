// Guards tap, data: what one tap archives and brings back, and that deleting needs the name written out
import { useRepository, audit, expect, pick, test, type Orchard } from "./orchard.ts";
import type { Page } from "@playwright/test";

// Archiving hides a project and stops its work, and it can come back. Only then it can be deleted, for good.

const undo = (page: Page) => page.getByRole("region", { name: "Just archived" });

/** Nobody works in the project, so one tap is enough. */
async function archive(page: Page, orchard: Orchard, id = "prj-pack") {
  const { name } = orchard.mock.project(id);
  await orchard.open(`projects/${id}`);
  await expect(page.locator("h1")).toHaveText(name);
  await pick(page, "Archive");
  await expect(undo(page)).toContainText(`${name} is archived.`);
  return name;
}

test("one tap archives a quiet project, and Undo brings it back paused", async ({ page, orchard }) => {
  const name = await archive(page, orchard);
  await expect(page).toHaveURL(/#\/home$/);
  await audit(page);
  expect(orchard.mock.world.projects.some(({ id }) => id === "prj-pack")).toBe(false);
  await undo(page).getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("h1")).toHaveText(name);
  await expect(page.getByRole("heading", { name: "Paused" })).toBeVisible();
  await expect(undo(page)).toHaveCount(0);
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/projects/prj-pack/archive", "/api/projects/prj-pack/bring-back"]);
});

test("the way to undo goes with the next click, and the project comes back from the list of projects", async ({ page, orchard }) => {
  const name = await archive(page, orchard);
  await page.getByRole("heading", { name: "Needs you" }).click();
  await expect(undo(page)).toHaveCount(0);
  // An old link says what became of it.
  await page.goto(`${orchard.url}#/projects/prj-pack`);
  await expect(page.locator("h1")).toHaveText(`${name} is archived`);
  await audit(page);
  await page.goto(`${orchard.url}#/projects/prj-pack/settings/work`);
  await expect(page.locator("h1")).toHaveText(`${name} is archived`);
  await page.goto(`${orchard.url}#/projects`);
  const row = page.getByRole("region", { name: "Archived" }).getByRole("listitem").filter({ hasText: name });
  await expect(row).toContainText(/\d+ tasks?/);
  await audit(page);
  // The page then comes long after the answer, with its title first.
  orchard.mock.slow = 200;
  await row.getByRole("button", { name: "Bring back" }).click();
  await expect(page.locator("h1")).toHaveText(name);
  await expect(page.getByRole("heading", { name: "Paused" })).toBeFocused();
});

test("a tap that comes before the page knows what is under way waits for that, and never asks without a reason", async ({ page, orchard }) => {
  let free = () => undefined as void;
  let fails = false;
  const hold = () => { const late = new Promise<void>((done) => { free = done; }); return late; };
  let late = hold();
  await page.route("**/api/projects/*/archive", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await late;
    await (fails ? route.fulfill({ status: 500, json: { error: "failed", message: "The disk is full." } }) : route.continue());
  });
  const asks = page.getByRole("heading", { name: /^Archive .*\?$/ });
  const waits = page.getByText("Looking what is under way in it…");
  // Somebody is at work, so it asks, with the reason.
  await orchard.open("projects/prj-orchard");
  await pick(page, "Archive");
  await expect(waits).toBeVisible();
  await expect(asks).toHaveCount(0);
  free();
  await expect(page.getByRole("region", { name: "Archive Orchard?" })).toContainText(/(is|are) at work, and stops?:/);
  await expect(asks).toBeFocused();
  // Nobody knows, so it says that, and asks nothing.
  [late, fails] = [hold(), true];
  await orchard.open("projects/prj-pack");
  await pick(page, "Archive");
  await expect(waits).toBeVisible();
  free();
  await expect(page.getByText("Nothing was archived. Orchard could not read what is under way in Engineering pack")).toBeFocused();
  await expect(asks).toHaveCount(0);
  await audit(page);
  expect(orchard.sent()).toEqual([]);
  // Nothing is under way, so it needs no question.
  fails = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(undo(page)).toContainText("Engineering pack is archived.");
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/projects/prj-pack/archive"]);
});

test("whoever is at work is named before they are stopped", async ({ page, orchard }) => {
  const id = "prj-orchard";
  await orchard.open(`projects/${id}`);
  await pick(page, "Archive");
  const card = page.getByRole("region", { name: "Archive Orchard?" });
  await expect(card.getByRole("heading")).toBeFocused();
  await expect(card).toContainText(/(is|are) at work, and stops?:/);
  expect(orchard.sent()).toEqual([]);
  await audit(page);
  await card.getByRole("button", { name: "Not now" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("button", { name: "More", exact: true })).toBeFocused();
  // The same from the settings.
  await orchard.open(`projects/${id}/settings`);
  await page.getByRole("region", { name: "Archive", exact: true }).getByRole("button", { name: "Archive" }).click();
  await card.getByRole("button", { name: "Archive" }).click();
  await expect(undo(page)).toBeVisible();
  expect(orchard.sent()).toMatchObject([{ body: { stops: expect.arrayContaining([expect.anything()]) } }]);
});

test("an archived project is deleted only after its name is written", async ({ page, orchard }) => {
  const name = await archive(page, orchard);
  const { shown } = orchard.mock.archived.get("prj-pack")!;
  shown.onlyHere = 2;
  await page.goto(`${orchard.url}#/projects`);
  await page.reload();
  const open = page.getByRole("button", { name: "Delete…" });
  await open.click();
  const dialog = page.getByRole("dialog", { name: `Delete ${name}?` });
  await expect(dialog).toContainText("Only a copy from before an upgrade still has them. Your repository stays as it is.");
  await expect(dialog).toContainText("2 tasks have work that Orchard couldn’t verify on a local branch. Deleting this project may erase the only copy.");
  await audit(page);
  const sure = dialog.getByRole("button", { name: "Delete", exact: true });
  await dialog.getByRole("textbox").fill(name.slice(0, -1));
  await expect(sure).toHaveAttribute("aria-disabled", "true");
  await dialog.getByRole("button", { name: "Keep it" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  // What was written is not kept for the next time.
  await open.click();
  await expect(dialog.getByRole("textbox")).toHaveValue("");
  await dialog.getByRole("textbox").fill(name);
  orchard.mock.stillRuns = true;
  await sure.click();
  await expect(dialog.getByRole("alert")).toContainText("is still stopping");
  orchard.mock.stillRuns = false;
  await sure.click();
  await expect(page.getByRole("region", { name: "Archived" })).toHaveCount(0);
  await expect(page.locator("h1")).toBeFocused();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/projects/prj-pack/delete", body: { name, onlyHere: 2 } });
});

test("the folder of an archived project leads back to it", async ({ page, orchard }) => {
  const { repo } = orchard.mock.project("prj-pack");
  const name = await archive(page, orchard);
  await page.goto(`${orchard.url}#/projects/new`);
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(repo);
  await expect(page.getByText(`You archived this as ${name}.`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add project" })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "Bring back" }).click();
  await expect(page.locator("h1")).toHaveText(name);
});
