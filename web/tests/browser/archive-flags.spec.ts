// Guards tap, data, rights: each flag needs its own decision before the project can be archived
import type { Page } from "@playwright/test";
import { audit, expect, part, pick, test } from "./orchard.ts";

const undo = (page: Page) => page.getByRole("region", { name: "Just archived" });
const pack = "projects/prj-pack";
const archiveCard = (page: Page) => page.getByRole("region", { name: "Archive Engineering pack?" });
const confirm = (page: Page) => archiveCard(page).getByRole("button", { name: "Archive", exact: true });
const off = "Turn off for everyone";
const leave = "Move it myself";

test("archive names similar flags, a failed action changes nothing, and each resolution is a separate tap", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-council");
  const one = mock.rolls(task, { flag: "review", share: "20%", flagPlace: "Market", flagPlaceBefore: "Kitchen" });
  const { share: _, flagPlace: _place, ...unknown } = one;
  task.rollouts.push({ ...unknown, id: "o-second", flag: "review-v2", artifactId: "art-second", shown: "m4", can: ["leave"] });
  await orchard.open(pack);
  await pick(page, "Archive");
  const card = archiveCard(page);
  const first = card.getByRole("group", { name: /^review ·/ });
  const second = card.getByRole("group", { name: /^review-v2 ·/ });
  await expect(card.getByRole("heading")).toBeFocused();
  await expect(first).toContainText("20% have it.");
  await expect(first).toContainText("Now at Market. Previously at Kitchen.");
  await expect(second).toContainText("Place unknown. Previously at Kitchen.");
  await expect(first.getByRole("link", { name: task.title })).toHaveAttribute("href", "#/tasks/t-council");
  await expect(first.getByRole("link", { name: "review" })).toHaveAttribute("href", "#/tasks/t-council?show=rollout&flag=o-t-council");
  await expect(second.getByRole("link", { name: "review-v2" })).toHaveAttribute("href", "#/tasks/t-council?show=rollout&flag=o-second");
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
  await pick(page, "Archive");
  await expect(card.getByRole("heading")).toBeFocused();
  await second.getByRole("link", { name: "review-v2" }).press("Enter");
  const target = part(page, "Rollout").getByRole("heading", { name: "review-v2" });
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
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
