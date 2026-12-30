// Guards tap, data, rights: each flag needs its own decision, what one tap archives and brings back, and that deleting needs the name written out
import { audit, expect, pick, test, type Orchard } from "./orchard.ts";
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
  await page.getByLabel("Repository folder").fill(repo);
  await expect(page.getByText(`You archived this as ${name}.`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add project" })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "Bring back" }).click();
  await expect(page.locator("h1")).toHaveText(name);
});

const pack = "projects/prj-pack";
const archiveCard = (page: Page) => page.getByRole("region", { name: "Archive Engineering pack?" });
const confirm = (page: Page) => archiveCard(page).getByRole("button", { name: "Archive", exact: true });
const off = "Turn off for everyone";
const leave = "Move it myself";

test("archive names similar flags, a failed action changes nothing, and each resolution is a separate tap", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-council");
  const one = mock.rolls(task, { flag: "review", share: "20%" });
  const { share: _, ...unknown } = one;
  task.rollouts.push({ ...unknown, id: "o-second", flag: "review-v2", artifactId: "art-second", shown: "m4", can: ["leave"] });
  await orchard.open(pack);
  await pick(page, "Archive");
  const card = archiveCard(page);
  const first = card.getByRole("group", { name: /^review ·/ });
  const second = card.getByRole("group", { name: /^review-v2 ·/ });
  await expect(card.getByRole("heading")).toBeFocused();
  await expect(first).toContainText("20% have it.");
  await expect(first.getByRole("link", { name: task.title })).toHaveAttribute("href", "#/tasks/t-council");
  await expect(first.getByRole("link", { name: "review" })).toHaveAttribute("href", "#/tasks/t-council?panel=artifact.t-council.art-flag");
  await expect(second.getByRole("link", { name: "review-v2" })).toHaveAttribute("href", "#/tasks/t-council?panel=artifact.t-council.art-second");
  await expect(second).toContainText("Not known who has it.");
  await expect(second.getByRole("button", { name: off })).toHaveCount(0);
  await expect(confirm(page)).toHaveCount(0);
  await audit(page);
  const path = "**/api/rollouts/o-t-council";
  await page.route(path, (route) => route.fulfill({ status: 422, json: { error: "blocked", message: "Cannot turn it off." } }));
  await first.getByRole("button", { name: off }).click();
  await expect(card.getByRole("alert")).toContainText("Cannot turn it off.");
  await expect(confirm(page)).toHaveCount(0);
  await page.unroute(path);
  await card.getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("button", { name: "More", exact: true })).toBeFocused();
  expect(orchard.sent()).toEqual([]);
  await orchard.open(`${pack}/settings`);
  await page.getByRole("region", { name: "Archive", exact: true }).getByRole("button", { name: "Archive" }).click();
  await first.getByRole("button", { name: off }).click();
  await expect(first).toHaveCount(0);
  await expect(second).toBeVisible();
  await expect(confirm(page)).toHaveCount(0);
  await second.getByRole("button", { name: leave }).click();
  await expect(second).toHaveCount(0);
  await expect(confirm(page)).toBeEnabled();
  expect(orchard.sent().map(({ path, body: { requestId: _, ...body } }) => ({ path, body }))).toEqual([
    { path: "/api/rollouts/o-t-council", body: { does: "off" } },
    { path: "/api/rollouts/o-second", body: { does: "leave", shown: "m4" } },
  ]);
  await confirm(page).click();
  await expect(undo(page)).toBeVisible();
});

test("a flag reopened after the preview brings back its task without silently retrying Archive", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-council");
  const one = mock.rolls(task);
  await orchard.open(pack);
  await pick(page, "Archive");
  const card = archiveCard(page);
  await card.getByRole("button", { name: off }).click();
  await expect(confirm(page)).toBeEnabled();
  // The external change is seen only in the last look of the Host.
  Object.assign(one, { share: "50%", shown: "m9", can: ["off", "leave"] });
  await confirm(page).click();
  await expect(card).toContainText("50% have it.");
  await expect(card.getByRole("link", { name: task.title })).toBeVisible();
  await expect(confirm(page)).toHaveCount(0);
  await card.getByRole("button", { name: "Cancel" }).click();
  await expect(card).toHaveCount(0);
  await expect(undo(page)).toHaveCount(0);
  expect(one.can).toContain("off");
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/rollouts/o-t-council", "/api/projects/prj-pack/archive"]);
});

test("a quiet project's last look can still open the archive question", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-council");
  const one = mock.rolls(task, { share: "0%", can: ["leave"] });
  await page.route("**/api/projects/prj-pack/archive", (route) => {
    if (route.request().method() === "POST") Object.assign(one, { share: "20%", shown: "m4", can: ["off", "leave"] });
    return route.continue();
  });
  await orchard.open(pack);
  await pick(page, "Archive");
  const card = archiveCard(page);
  await expect(card).toContainText("20% have it.");
  await expect(card.getByRole("button", { name: leave })).toBeEnabled();
  await expect(card.getByRole("link", { name: task.title })).toHaveAttribute("href", "#/tasks/t-council");
  await expect(confirm(page)).toHaveCount(0);
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/projects/prj-pack/archive"]);
});

test("a changed flag needs a fresh read to take over but can still be turned off", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-council");
  const one = mock.rolls(task, { share: "20%" });
  await orchard.open(pack);
  await pick(page, "Archive");
  const card = archiveCard(page);
  const move = card.getByRole("button", { name: leave });
  await expect(move).toBeEnabled();
  // The Host can withdraw the choice while the flag moves.
  Object.assign(one, { shown: "m5", share: "50%", can: ["off"] });
  mock.changed([task.id]);
  await expect(move).toHaveCount(0);
  one.can = ["off", "leave"];
  mock.changed([task.id], [task.projectId]);
  await expect(card).toContainText("50% have it.");
  await expect(move).toBeDisabled();
  await expect(card.getByRole("button", { name: off })).toBeEnabled();
  await card.getByRole("button", { name: "I read what changed" }).click();
  await move.click();
  await expect(confirm(page)).toBeEnabled();
  expect(orchard.sent().map(({ body }) => body)).toEqual([{ does: "leave", shown: "m5", requestId: expect.any(String) }]);
});

test("a lost answer to Turn off keeps the watch and never retries Archive", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-council");
  const one = mock.rolls(task);
  await orchard.open(pack);
  await pick(page, "Archive");
  const card = archiveCard(page);
  await page.route("**/api/rollouts/o-t-council", (route) => route.abort());
  await card.getByRole("button", { name: off }).click();
  await expect(card.getByRole("alert")).toBeVisible();
  await expect(card.getByRole("link", { name: one.flag })).toBeVisible();
  await expect(confirm(page)).toHaveCount(0);
  await card.getByRole("button", { name: "Cancel" }).click();
  await expect(card).toHaveCount(0);
  expect(one.can).toContain("off");
  expect(orchard.sent()).toEqual([]);
});
