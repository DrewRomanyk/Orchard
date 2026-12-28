import type { Locator, Page } from "@playwright/test";
import { audit, dock, expect, part, startLater, step, test } from "./orchard.ts";

const flag = (page: Page): Locator => part(page, "Rollout").getByRole("region", { name: "who-pays" });

test("a design says what Orchard would do with its flag, and the yes to it is a part of the approval", async ({ page, orchard }) => {
  orchard.mock.plans(orchard.mock.task("t-guide"));
  await orchard.open("tasks/t-guide");
  const asks = page.getByRole("region", { name: "Approve r1" });
  const plan = asks.getByRole("group", { name: "Rollout of who-pays" });
  await expect(plan).toContainText("Orchard moves “who-pays” by itself: 10% for 1 day, 50% for 2 days, 100% for 1 day.");
  await expect(plan.getByRole("list", { name: "Steps of who-pays" }).getByRole("listitem")).toHaveText(["10%1 day", "50%2 days", "100%1 day"]);
  await expect(asks.getByRole("checkbox", { name: "Let Orchard move this flag by this schedule" })).toBeChecked();
  await audit(page);
  await (await startLater(page)).click();
  await expect(flag(page)).toContainText("It waits until this change is merged.");
  expect(orchard.sent().at(-1)?.body).toMatchObject({ rollouts: [{ says: "Orchard moves “who-pays” by itself: 10% for 1 day, 50% for 2 days, 100% for 1 day.", shown: "k1 k2" }] });
});

test("a design whose flag is not there yet can be approved, and the flag gets its yes later", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-guide");
  mock.plans(task, ["Link the flag to this task. The design calls it flags.json#who-pays."]);
  await orchard.open("tasks/t-guide");
  await expect(page.getByRole("region", { name: "Approve r1" })).toContainText("Link the flag to this task.");
  await expect(page.getByRole("checkbox", { name: /^Let Orchard move/ })).toHaveCount(0);
  await (await startLater(page)).click();
  const rollout = part(page, "Rollout");
  const yes = rollout.getByRole("button", { name: "Let Orchard move it" });
  await expect(yes).toBeDisabled();
  expect(orchard.sent().at(-1)?.body).not.toHaveProperty("rollouts");
  mock.plans(task);
  await expect(yes).toBeEnabled();
  await audit(page);
  // Its kind does something else now, with the same sentence.
  task.rolloutPlans!.plans[0]!.shown = "k1 k3";
  mock.changed([task.id], [task.projectId]);
  await expect(yes).toBeDisabled();
  await expect(rollout).toContainText("what Orchard would do with the flag");
  await rollout.getByRole("button", { name: "I read what changed" }).click();
  await expect(yes).toBeEnabled();
  await yes.click();
  expect(orchard.sent().at(-1)?.body).toMatchObject({ rollouts: [{ shown: "k1 k3" }] });
  await expect(flag(page)).toContainText("It waits until this change is merged.");
});

test("a schedule that Orchard cannot read holds the approval", async ({ page, orchard }) => {
  const task = orchard.mock.task("t-guide");
  task.rolloutPlans = { plans: [], wrong: "The schedule of “who-pays” does not say “steps”." };
  await orchard.open("tasks/t-guide");
  await expect(page.getByRole("region", { name: "Approve r1" })).toContainText("The schedule of “who-pays” does not say “steps”.");
  await expect(await startLater(page)).toBeDisabled();
});

test("an open flag shows its step, and pausing and turning it off are one tap away", async ({ page, orchard }) => {
  orchard.mock.rolls(orchard.mock.task("t-index"));
  await orchard.open("tasks/t-index");
  await expect(flag(page)).toContainText("10% have it");
  await expect(flag(page).getByRole("list", { name: "Steps of who-pays" }).locator("[aria-current=step]")).toContainText("10%");
  await expect(step(page, "10%")).toHaveAttribute("aria-current", "step");
  await expect(flag(page)).toContainText("errors.jsonl good up to 0.1, off from 0.2, with 500 measured at least");
  await audit(page);
  await flag(page).getByRole("button", { name: "Pause" }).click();
  await expect(flag(page)).toContainText("You paused it. A crossed limit still turns it off.");
  await flag(page).getByRole("button", { name: "Go on" }).click();
  await expect(flag(page).getByRole("button", { name: "Pause" })).toBeVisible();

  await flag(page).getByRole("button", { name: "Turn off for everyone" }).click();
  // What it asks then stands where the task asks everything.
  const asks = dock(page).getByRole("group", { name: "Flag who-pays" }).or(page.getByRole("main").getByRole("group", { name: "Flag who-pays" })).first();
  await expect(asks).toContainText("Shall it begin again with 10%?");
  await audit(page);
  await asks.getByRole("button", { name: "Begin again with 10%" }).click();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/rollouts/o-t-index", body: { does: "yes", asks: "again 10%" } });
  await expect(asks).toHaveCount(0);

  await flag(page).getByText("Moves and what you agreed to").click();
  await flag(page).getByRole("button", { name: "Move it myself" }).click();
  await expect(flag(page)).toContainText("You move this flag yourself now.");
  await expect(flag(page).getByRole("button", { name: /Pause|Turn off/ })).toHaveCount(0);
});

test("a flag that waits for the owner stands in the inbox and leads to its question", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.rolls(mock.task("t-index"), { state: "asks", now: "Somebody else moved it to 60%. Shall Orchard go on from there?", asks: { id: "moved_by_hand 60%", yes: "Go on from 60%" }, can: ["yes", "off", "leave"] });
  await orchard.open("needs-you");
  const row = page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: "Somebody else moved it to 60%." });
  await row.getByRole("link", { name: /^Flag: / }).click();
  await expect(page.getByRole("button", { name: "Go on from 60%" })).toBeVisible();
  // It moved once more, so the old question is none any more.
  mock.rolls(mock.task("t-index"), { state: "asks", now: "Somebody else moved it to 70%. Shall Orchard go on from there?", asks: { id: "moved_by_hand 70%", yes: "Go on from 70%" }, can: ["yes", "off", "leave"] });
  await expect(page.getByRole("button", { name: "Go on from 70%" })).toBeVisible();
});
